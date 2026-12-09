'use strict';

const crypto = require('node:crypto');

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    const [existingOrgs] = await queryInterface.sequelize.query(
      "SELECT id FROM organizations WHERE slug = 'acme-enterprise' LIMIT 1;"
    );
    if (existingOrgs.length > 0) {
      return;
    }

    const { PutObjectCommand } = await import('@aws-sdk/client-s3');
    const { env } = await import('../../config/env.js');
    const { s3InternalClient } = await import('../../config/s3.js');
    const {
      AuditLog,
      Department,
      FileVersion,
      Notification,
      Organization,
      OrganizationMember,
      OrganizationSettings,
      Task,
      TaskActivity,
      TaskAssignmentHistory,
      TaskComment,
      TaskFile,
      TaskMilestone,
      TaskTimeEntry,
      User,
    } = await import('../models/index.js');
    const { withAuthUserTransaction, withTenantTransaction } = await import('../rlsContext.js');
    const { provisionDefaultRolesForOrganization, provisionEmployeeForMember } = await import(
      '../../modules/roles/roles.service.js'
    );
    const { scheduleAutomaticComparisonsForVersion } = await import(
      '../../modules/comparisons/comparisons.service.js'
    );
    const { closeAllQueues } = await import('../../queues/index.js');
    const { hashPassword } = await import('../../utils/crypto.js');

    const demoPasswordHash = await hashPassword('DemoPass123!');
    const now = new Date();
    const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const twoHoursAgo = new Date(now.getTime() - 120 * 60 * 1000);
    const thirtyMinAgo = new Date(now.getTime() - 30 * 60 * 1000);
    const twoDaysFromNow = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000);
    const fourDaysFromNow = new Date(now.getTime() + 4 * 24 * 60 * 60 * 1000);

    const orgId = crypto.randomUUID();

    // Shared employee pool: Managers (Anshup, Udhaya Sankar) can assign work to any Employee (Aman, Yash, Kajal Singh, Shikha Raghav)
    const userSpecs = [
      {
        key: 'anshup',
        id: crypto.randomUUID(),
        name: 'Anshup',
        email: 'anshup@acme.local',
        role: 'organization_owner',
        designation: 'Engineering & Operations Manager',
        code: 'MGR-001',
      },
      {
        key: 'udhaya',
        id: crypto.randomUUID(),
        name: 'Udhaya Sankar',
        email: 'udhaya.sankar@acme.local',
        role: 'line_manager',
        designation: 'Analytics & Delivery Manager',
        code: 'MGR-002',
      },
      {
        key: 'aman',
        id: crypto.randomUUID(),
        name: 'Aman',
        email: 'aman@acme.local',
        role: 'employee',
        designation: 'Software Engineer',
        code: 'EMP-001',
      },
      {
        key: 'yash',
        id: crypto.randomUUID(),
        name: 'Yash',
        email: 'yash@acme.local',
        role: 'employee',
        designation: 'Operations Specialist',
        code: 'EMP-002',
      },
      {
        key: 'kajal',
        id: crypto.randomUUID(),
        name: 'Kajal Singh',
        email: 'kajal.singh@acme.local',
        role: 'employee',
        designation: 'Financial Analyst',
        code: 'EMP-003',
      },
      {
        key: 'shikha',
        id: crypto.randomUUID(),
        name: 'Shikha Raghav',
        email: 'shikha.raghav@acme.local',
        role: 'employee',
        designation: 'Data & Quality Analyst',
        code: 'EMP-004',
      },
    ];

    for (const u of userSpecs) {
      const [existingUser] = await queryInterface.sequelize.query(
        'SELECT id FROM users WHERE LOWER(email) = LOWER(:email) LIMIT 1;',
        { replacements: { email: u.email } }
      );
      if (existingUser.length > 0) {
        u.id = existingUser[0].id;
        continue;
      }

      await withAuthUserTransaction(u.id, async (transaction) => {
        await User.create(
          {
            id: u.id,
            name: u.name,
            email: u.email,
            password_hash: demoPasswordHash,
            status: 'active',
            email_verified_at: now,
          },
          { transaction }
        );
      });
    }

    const byKey = Object.fromEntries(userSpecs.map((u) => [u.key, u]));
    let comparisonJobs = [];

    try {
      comparisonJobs = await withTenantTransaction(orgId, async (transaction) => {
        await Organization.create(
          {
            id: orgId,
            name: 'Acme Enterprise',
            slug: 'acme-enterprise',
            email: 'ops@acme.local',
            status: 'active',
            subscription_plan: 'enterprise',
          },
          { transaction }
        );

        await OrganizationSettings.create(
          {
            organization_id: orgId,
            require_email_verification: true,
            allow_overlapping_time_entries: false,
            auto_run_comparisons: true,
            default_task_requires_approval: true,
            working_hours_per_day: 8.0,
            timezone: 'UTC',
          },
          { transaction }
        );

        await provisionDefaultRolesForOrganization(orgId, transaction);

        const employees = {};
        for (const u of userSpecs) {
          await OrganizationMember.create(
            {
              organization_id: orgId,
              user_id: u.id,
              role: u.role,
              status: 'active',
              joined_at: now,
            },
            { transaction }
          );

          employees[u.key] = await provisionEmployeeForMember(
            {
              organizationId: orgId,
              userId: u.id,
              roleSlug: u.role,
              designation: u.designation,
              employeeCode: u.code,
            },
            transaction
          );
        }

        const opsDept = await Department.create(
          {
            organization_id: orgId,
            name: 'Operations & Engineering',
            description: 'Platform operations, service health, and SLA delivery',
            manager_employee_id: employees.anshup.id,
            status: 'active',
          },
          { transaction }
        );

        const analyticsDept = await Department.create(
          {
            organization_id: orgId,
            name: 'Analytics & Finance',
            description: 'Revenue tracking, reporting, and quality audits',
            manager_employee_id: employees.udhaya.id,
            status: 'active',
          },
          { transaction }
        );

        // Shared employee pool: do not lock employees 2-and-2 to specific managers so any manager can assign work to any employee
        await employees.anshup.update(
          { department_id: opsDept.id, manager_id: null },
          { transaction }
        );
        await employees.udhaya.update(
          { department_id: analyticsDept.id, manager_id: null },
          { transaction }
        );
        await employees.aman.update(
          { department_id: opsDept.id, manager_id: null },
          { transaction }
        );
        await employees.yash.update(
          { department_id: opsDept.id, manager_id: null },
          { transaction }
        );
        await employees.kajal.update(
          { department_id: analyticsDept.id, manager_id: null },
          { transaction }
        );
        await employees.shikha.update(
          { department_id: analyticsDept.id, manager_id: null },
          { transaction }
        );

        // Initial tasks (either manager can assign tasks to any employee across departments)
        const task1 = await Task.create(
          {
            organization_id: orgId,
            task_number: 'TSK-0001',
            title: 'Daily Server & API Latency Report',
            description:
              'Track daily API response time and error rates across core endpoints, upload each day version, and submit for manager review.',
            created_by: employees.anshup.id,
            assigned_to: employees.aman.id,
            department_id: opsDept.id,
            priority: 'high',
            status: 'submitted',
            visibility: 'organization',
            estimated_minutes: 180,
            start_date: yesterday,
            due_date: twoDaysFromNow,
            progress: 100,
            requires_approval: true,
          },
          { transaction }
        );

        const task2 = await Task.create(
          {
            organization_id: orgId,
            task_number: 'TSK-0002',
            title: 'Vendor Access & SLA Compliance Sheet',
            description:
              'Audit partner API credentials and update the SLA status sheet with latest verification dates.',
            created_by: employees.anshup.id,
            assigned_to: employees.yash.id,
            department_id: opsDept.id,
            priority: 'medium',
            status: 'in_progress',
            visibility: 'department',
            estimated_minutes: 120,
            start_date: twoHoursAgo,
            due_date: fourDaysFromNow,
            progress: 50,
            requires_approval: true,
          },
          { transaction }
        );

        const task3 = await Task.create(
          {
            organization_id: orgId,
            task_number: 'TSK-0003',
            title: 'Weekly Revenue & Cost Reconciliation',
            description:
              'Reconcile weekly client billing CSV against cost center totals and highlight day-over-day adjustments.',
            created_by: employees.udhaya.id,
            assigned_to: employees.kajal.id,
            department_id: analyticsDept.id,
            priority: 'urgent',
            status: 'under_review',
            visibility: 'organization',
            estimated_minutes: 240,
            start_date: yesterday,
            due_date: twoDaysFromNow,
            progress: 100,
            requires_approval: true,
          },
          { transaction }
        );

        const task4 = await Task.create(
          {
            organization_id: orgId,
            task_number: 'TSK-0004',
            title: 'Customer Support Feedback Summary',
            description:
              'Compile weekly support ticket categories and upload the summary report for review.',
            created_by: employees.udhaya.id,
            assigned_to: employees.shikha.id,
            department_id: analyticsDept.id,
            priority: 'medium',
            status: 'assigned',
            visibility: 'department',
            estimated_minutes: 150,
            due_date: fourDaysFromNow,
            progress: 0,
            requires_approval: true,
          },
          { transaction }
        );

        await TaskAssignmentHistory.bulkCreate(
          [
            {
              organization_id: orgId,
              task_id: task1.id,
              previous_employee_id: null,
              new_employee_id: employees.aman.id,
              changed_by: employees.anshup.id,
              reason: 'Assigned by Manager Anshup',
            },
            {
              organization_id: orgId,
              task_id: task2.id,
              previous_employee_id: null,
              new_employee_id: employees.yash.id,
              changed_by: employees.anshup.id,
              reason: 'Assigned by Manager Anshup',
            },
            {
              organization_id: orgId,
              task_id: task3.id,
              previous_employee_id: null,
              new_employee_id: employees.kajal.id,
              changed_by: employees.udhaya.id,
              reason: 'Assigned by Manager Udhaya Sankar',
            },
            {
              organization_id: orgId,
              task_id: task4.id,
              previous_employee_id: null,
              new_employee_id: employees.shikha.id,
              changed_by: employees.udhaya.id,
              reason: 'Assigned by Manager Udhaya Sankar',
            },
          ],
          { transaction }
        );

        await TaskMilestone.bulkCreate(
          [
            {
              organization_id: orgId,
              task_id: task1.id,
              title: 'Collect latency metrics & publish updated daily CSV',
              weight: 100,
              status: 'completed',
              sequence: 1,
              completed_at: thirtyMinAgo,
              completed_by: employees.aman.id,
            },
            {
              organization_id: orgId,
              task_id: task2.id,
              title: 'Verify vendor credentials & SLA sheet',
              weight: 50,
              status: 'completed',
              sequence: 1,
              completed_at: thirtyMinAgo,
              completed_by: employees.yash.id,
            },
            {
              organization_id: orgId,
              task_id: task2.id,
              title: 'Submit final SLA verification pack',
              weight: 50,
              status: 'pending',
              sequence: 2,
            },
            {
              organization_id: orgId,
              task_id: task3.id,
              title: 'Finalize weekly revenue reconciliation sheet',
              weight: 100,
              status: 'completed',
              sequence: 1,
              completed_at: thirtyMinAgo,
              completed_by: employees.kajal.id,
            },
          ],
          { transaction }
        );

        // Files in MinIO: Task 1 (Aman: v1 yesterday -> v2 today), Task 2 (Yash: v1), Task 3 (Kajal: v1 -> v2)
        const amanCsvV1 = Buffer.from(
          'service,avg_latency_ms,error_rate,status,updated_by\nauth-api,145,0.4%,healthy,Aman\nbilling-api,210,1.2%,warning,Aman\nsearch-api,180,0.6%,healthy,Aman\n'
        );
        const amanCsvV2 = Buffer.from(
          'service,avg_latency_ms,error_rate,status,updated_by\nauth-api,112,0.1%,healthy,Aman\nbilling-api,164,0.3%,healthy,Aman\nsearch-api,180,0.6%,healthy,Aman\nnotifications-api,98,0.0%,healthy,Aman\n'
        );

        const yashCsvV1 = Buffer.from(
          'vendor,access_tier,sla_target,verified\nCloudStorage,production,99.9%,yes\nPaymentGateway,sandbox,99.5%,pending\n'
        );

        const kajalCsvV1 = Buffer.from(
          'account,revenue_inr,expense_inr,owner\nNorth-Region,450000,120000,Kajal Singh\nSouth-Region,380000,95000,Kajal Singh\n'
        );
        const kajalCsvV2 = Buffer.from(
          'account,revenue_inr,expense_inr,owner\nNorth-Region,485000,118000,Kajal Singh\nSouth-Region,380000,95000,Kajal Singh\nWest-Region,275000,68000,Kajal Singh\n'
        );

        const amanFileId = crypto.randomUUID();
        const amanKey1 = `orgs/${orgId}/tasks/${task1.id}/files/${amanFileId}/${crypto.randomUUID()}_latency_yesterday_v1.csv`;
        const amanKey2 = `orgs/${orgId}/tasks/${task1.id}/files/${amanFileId}/${crypto.randomUUID()}_latency_today_v2.csv`;

        const yashFileId = crypto.randomUUID();
        const yashKey1 = `orgs/${orgId}/tasks/${task2.id}/files/${yashFileId}/${crypto.randomUUID()}_vendor_sla_v1.csv`;

        const kajalFileId = crypto.randomUUID();
        const kajalKey1 = `orgs/${orgId}/tasks/${task3.id}/files/${kajalFileId}/${crypto.randomUUID()}_revenue_yesterday_v1.csv`;
        const kajalKey2 = `orgs/${orgId}/tasks/${task3.id}/files/${kajalFileId}/${crypto.randomUUID()}_revenue_today_v2.csv`;

        for (const [key, buf] of [
          [amanKey1, amanCsvV1],
          [amanKey2, amanCsvV2],
          [yashKey1, yashCsvV1],
          [kajalKey1, kajalCsvV1],
          [kajalKey2, kajalCsvV2],
        ]) {
          await s3InternalClient.send(
            new PutObjectCommand({
              Bucket: env.S3_BUCKET,
              Key: key,
              Body: buf,
              ContentType: 'text/csv',
            })
          );
        }

        // Task 1 files (Aman)
        await TaskFile.create(
          {
            id: amanFileId,
            organization_id: orgId,
            task_id: task1.id,
            title: 'API Latency & Error Sheet',
            category: 'employee_working',
            created_by: employees.aman.id,
          },
          { transaction }
        );
        const amanVer1 = await FileVersion.create(
          {
            organization_id: orgId,
            task_file_id: amanFileId,
            version_number: 1,
            storage_key: amanKey1,
            original_filename: 'latency_yesterday_v1.csv',
            mime_type: 'text/csv',
            file_size: amanCsvV1.length,
            sha256_hash: crypto.createHash('sha256').update(amanCsvV1).digest('hex'),
            scan_status: 'clean',
            scan_detail: 'stream: OK',
            uploaded_by: employees.aman.id,
            uploaded_at: yesterday,
            change_description: 'Yesterday baseline latency export',
          },
          { transaction }
        );
        const amanVer2 = await FileVersion.create(
          {
            organization_id: orgId,
            task_file_id: amanFileId,
            version_number: 2,
            storage_key: amanKey2,
            original_filename: 'latency_today_v2.csv',
            mime_type: 'text/csv',
            file_size: amanCsvV2.length,
            sha256_hash: crypto.createHash('sha256').update(amanCsvV2).digest('hex'),
            scan_status: 'clean',
            scan_detail: 'stream: OK',
            uploaded_by: employees.aman.id,
            uploaded_at: thirtyMinAgo,
            change_description: 'Today update: fixed billing-api latency and added notifications-api',
          },
          { transaction }
        );
        await TaskFile.update(
          { reference_version_id: amanVer1.id },
          { where: { id: amanFileId, organization_id: orgId }, transaction }
        );

        // Task 2 file (Yash)
        await TaskFile.create(
          {
            id: yashFileId,
            organization_id: orgId,
            task_id: task2.id,
            title: 'Vendor SLA Verification Sheet',
            category: 'employee_working',
            created_by: employees.yash.id,
          },
          { transaction }
        );
        await FileVersion.create(
          {
            organization_id: orgId,
            task_file_id: yashFileId,
            version_number: 1,
            storage_key: yashKey1,
            original_filename: 'vendor_sla_v1.csv',
            mime_type: 'text/csv',
            file_size: yashCsvV1.length,
            sha256_hash: crypto.createHash('sha256').update(yashCsvV1).digest('hex'),
            scan_status: 'clean',
            scan_detail: 'stream: OK',
            uploaded_by: employees.yash.id,
            uploaded_at: twoHoursAgo,
            change_description: 'Initial vendor SLA verification status',
          },
          { transaction }
        );

        // Task 3 files (Kajal Singh)
        await TaskFile.create(
          {
            id: kajalFileId,
            organization_id: orgId,
            task_id: task3.id,
            title: 'Weekly Revenue Sheet',
            category: 'employee_working',
            created_by: employees.kajal.id,
          },
          { transaction }
        );
        const kajalVer1 = await FileVersion.create(
          {
            organization_id: orgId,
            task_file_id: kajalFileId,
            version_number: 1,
            storage_key: kajalKey1,
            original_filename: 'revenue_yesterday_v1.csv',
            mime_type: 'text/csv',
            file_size: kajalCsvV1.length,
            sha256_hash: crypto.createHash('sha256').update(kajalCsvV1).digest('hex'),
            scan_status: 'clean',
            scan_detail: 'stream: OK',
            uploaded_by: employees.kajal.id,
            uploaded_at: yesterday,
            change_description: 'Yesterday North & South revenue totals',
          },
          { transaction }
        );
        const kajalVer2 = await FileVersion.create(
          {
            organization_id: orgId,
            task_file_id: kajalFileId,
            version_number: 2,
            storage_key: kajalKey2,
            original_filename: 'revenue_today_v2.csv',
            mime_type: 'text/csv',
            file_size: kajalCsvV2.length,
            sha256_hash: crypto.createHash('sha256').update(kajalCsvV2).digest('hex'),
            scan_status: 'clean',
            scan_detail: 'stream: OK',
            uploaded_by: employees.kajal.id,
            uploaded_at: thirtyMinAgo,
            change_description: 'Updated North-Region revenue and added West-Region account',
          },
          { transaction }
        );
        await TaskFile.update(
          { reference_version_id: kajalVer1.id },
          { where: { id: kajalFileId, organization_id: orgId }, transaction }
        );

        await TaskTimeEntry.create(
          {
            organization_id: orgId,
            task_id: task1.id,
            employee_id: employees.aman.id,
            entry_type: 'manual',
            started_at: twoHoursAgo,
            ended_at: thirtyMinAgo,
            duration_minutes: 90,
            notes: 'Collected today API latency metrics and verified billing optimization',
            is_billable: true,
            status: 'stopped',
          },
          { transaction }
        );

        // Comments visible directly on manager dashboard cards & task detail
        await TaskComment.bulkCreate(
          [
            {
              organization_id: orgId,
              task_id: task1.id,
              author_employee_id: employees.anshup.id,
              body: 'Please verify billing-api latency reduction and upload today metrics file.',
              mentions: [employees.aman.id],
            },
            {
              organization_id: orgId,
              task_id: task1.id,
              author_employee_id: employees.aman.id,
              body: 'Uploaded latency_today_v2.csv: billing-api dropped from 210ms to 164ms and added notifications-api.',
              mentions: [employees.anshup.id],
            },
            {
              organization_id: orgId,
              task_id: task2.id,
              author_employee_id: employees.yash.id,
              body: 'CloudStorage SLA verified; waiting on PaymentGateway sandbox sign-off before submitting.',
              mentions: [employees.anshup.id],
            },
            {
              organization_id: orgId,
              task_id: task3.id,
              author_employee_id: employees.kajal.id,
              body: 'Uploaded today revenue v2 with updated North-Region figures and new West-Region totals.',
              mentions: [employees.udhaya.id],
            },
          ],
          { transaction }
        );

        await TaskActivity.bulkCreate(
          [
            {
              organization_id: orgId,
              task_id: task1.id,
              actor_employee_id: employees.anshup.id,
              activity_type: 'task.created',
              entity_type: 'task',
              entity_id: task1.id,
              summary: 'Anshup assigned TSK-0001 to Aman',
            },
            {
              organization_id: orgId,
              task_id: task1.id,
              actor_employee_id: employees.aman.id,
              activity_type: 'file.version_uploaded',
              entity_type: 'file_version',
              entity_id: amanVer2.id,
              summary: 'Aman uploaded v2 of API Latency & Error Sheet (latency_today_v2.csv)',
            },
            {
              organization_id: orgId,
              task_id: task1.id,
              actor_employee_id: employees.aman.id,
              activity_type: 'task.submit',
              entity_type: 'task',
              entity_id: task1.id,
              summary: 'Aman submitted work for Manager Anshup review',
            },
            {
              organization_id: orgId,
              task_id: task3.id,
              actor_employee_id: employees.kajal.id,
              activity_type: 'task.submit',
              entity_type: 'task',
              entity_id: task3.id,
              summary: 'Kajal Singh submitted v2 revenue workbook for Udhaya Sankar review',
            },
          ],
          { transaction }
        );

        await Notification.bulkCreate(
          [
            {
              organization_id: orgId,
              recipient_user_id: byKey.anshup.id,
              recipient_employee_id: employees.anshup.id,
              event_type: 'task.submit',
              title: 'Aman submitted Daily Server & API Latency Report',
              body: 'TSK-0001 updated to v2 (latency_today_v2.csv) and submitted for your review.',
              resource_type: 'task',
              resource_id: task1.id,
              action_url: `/app/tasks/${task1.id}`,
            },
            {
              organization_id: orgId,
              recipient_user_id: byKey.udhaya.id,
              recipient_employee_id: employees.udhaya.id,
              event_type: 'task.submit',
              title: 'Kajal Singh submitted Weekly Revenue & Cost Reconciliation',
              body: 'TSK-0003 updated to v2 (revenue_today_v2.csv) and ready for approval.',
              resource_type: 'task',
              resource_id: task3.id,
              action_url: `/app/tasks/${task3.id}`,
            },
          ],
          { transaction }
        );

        await AuditLog.create(
          {
            organization_id: orgId,
            actor_user_id: byKey.anshup.id,
            action: 'DEMO_WORKSPACE_SEEDED',
            resource_type: 'organization',
            resource_id: orgId,
            metadata: { slug: 'acme-enterprise', demoUsers: userSpecs.length },
          },
          { transaction }
        );

        return [
          {
            organizationId: orgId,
            taskId: task1.id,
            taskFileId: amanFileId,
            targetVersionId: amanVer2.id,
            requestedByEmployeeId: employees.aman.id,
            actorUserId: byKey.aman.id,
          },
          {
            organizationId: orgId,
            taskId: task3.id,
            taskFileId: kajalFileId,
            targetVersionId: kajalVer2.id,
            requestedByEmployeeId: employees.kajal.id,
            actorUserId: byKey.kajal.id,
          },
        ];
      });

      for (const job of comparisonJobs) {
        await scheduleAutomaticComparisonsForVersion(job);
      }
    } finally {
      await closeAllQueues().catch(() => {});
    }
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(
      "TRUNCATE TABLE file_comparisons, comparison_artifacts, file_versions, task_files, task_comments, task_activities, task_milestones, task_time_entry_audits, task_time_entries, task_assignment_history, task_approvals, task_waiting_periods, requirement_attachments, requirement_responses, requirement_recipients, task_requirements, tasks, employee_roles, employees, departments, roles, organization_invitations, organization_members, organization_settings, organizations, notifications, notification_preferences, user_sessions, email_verification_tokens, password_reset_tokens, audit_logs, users RESTART IDENTITY CASCADE;"
    );
  },
};
