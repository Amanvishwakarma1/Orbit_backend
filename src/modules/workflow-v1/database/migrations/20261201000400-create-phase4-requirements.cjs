'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    // 1. task_requirements
    await queryInterface.createTable('task_requirements', {
      id: {
        type: Sequelize.UUID,
        primaryKey: true,
        allowNull: false,
        defaultValue: Sequelize.literal('gen_random_uuid()'),
      },
      organization_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'organizations', key: 'id' },
        onDelete: 'CASCADE',
      },
      task_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      requested_by: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      title: {
        type: Sequelize.STRING(250),
        allowNull: false,
      },
      description: {
        type: Sequelize.TEXT,
        allowNull: true,
      },
      request_type: {
        type: Sequelize.ENUM('employee', 'department', 'manager'),
        allowNull: false,
      },
      target_department_id: {
        type: Sequelize.UUID,
        allowNull: true,
      },
      status: {
        type: Sequelize.ENUM(
          'pending',
          'accepted',
          'clarification_requested',
          'rejected',
          'fulfilled',
          'cancelled'
        ),
        allowNull: false,
        defaultValue: 'pending',
      },
      priority: {
        type: Sequelize.ENUM('low', 'medium', 'high', 'urgent'),
        allowNull: false,
        defaultValue: 'medium',
      },
      is_blocking: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: true,
      },
      response_due_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      fulfilled_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
      updated_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    });

    await queryInterface.addConstraint('task_requirements', {
      fields: ['organization_id', 'id'],
      type: 'unique',
      name: 'task_requirements_org_id_uq',
    });
    await queryInterface.addConstraint('task_requirements', {
      fields: ['organization_id', 'task_id'],
      type: 'foreign key',
      name: 'task_requirements_task_org_fk',
      references: { table: 'tasks', fields: ['organization_id', 'id'] },
      onDelete: 'CASCADE',
    });
    await queryInterface.addConstraint('task_requirements', {
      fields: ['organization_id', 'requested_by'],
      type: 'foreign key',
      name: 'task_requirements_requested_by_org_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'RESTRICT',
    });
    await queryInterface.addConstraint('task_requirements', {
      fields: ['organization_id', 'target_department_id'],
      type: 'foreign key',
      name: 'task_requirements_target_dept_org_fk',
      references: { table: 'departments', fields: ['organization_id', 'id'] },
      onDelete: 'SET NULL',
    });
    await queryInterface.addIndex('task_requirements', ['organization_id', 'task_id', 'status'], {
      name: 'task_requirements_org_task_status_idx',
    });

    // 2. requirement_recipients
    await queryInterface.createTable('requirement_recipients', {
      id: {
        type: Sequelize.UUID,
        primaryKey: true,
        allowNull: false,
        defaultValue: Sequelize.literal('gen_random_uuid()'),
      },
      organization_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      requirement_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      recipient_employee_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      is_primary: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      status: {
        type: Sequelize.ENUM(
          'pending',
          'accepted',
          'clarification_requested',
          'rejected',
          'fulfilled',
          'cancelled'
        ),
        allowNull: false,
        defaultValue: 'pending',
      },
      responded_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
      updated_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    });

    await queryInterface.addConstraint('requirement_recipients', {
      fields: ['organization_id', 'requirement_id'],
      type: 'foreign key',
      name: 'req_recipients_req_org_fk',
      references: { table: 'task_requirements', fields: ['organization_id', 'id'] },
      onDelete: 'CASCADE',
    });
    await queryInterface.addConstraint('requirement_recipients', {
      fields: ['organization_id', 'recipient_employee_id'],
      type: 'foreign key',
      name: 'req_recipients_emp_org_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'CASCADE',
    });
    await queryInterface.addConstraint('requirement_recipients', {
      fields: ['requirement_id', 'recipient_employee_id'],
      type: 'unique',
      name: 'req_recipients_req_emp_uq',
    });
    await queryInterface.addIndex('requirement_recipients', ['organization_id', 'recipient_employee_id', 'status'], {
      name: 'req_recipients_org_emp_status_idx',
    });

    // 3. requirement_responses
    await queryInterface.createTable('requirement_responses', {
      id: {
        type: Sequelize.UUID,
        primaryKey: true,
        allowNull: false,
        defaultValue: Sequelize.literal('gen_random_uuid()'),
      },
      organization_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      requirement_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      recipient_employee_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      response_type: {
        type: Sequelize.ENUM(
          'accept',
          'reject',
          'clarification_request',
          'clarification_reply',
          'fulfill',
          'comment'
        ),
        allowNull: false,
      },
      message: {
        type: Sequelize.TEXT,
        allowNull: false,
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    });

    await queryInterface.addConstraint('requirement_responses', {
      fields: ['organization_id', 'requirement_id'],
      type: 'foreign key',
      name: 'req_responses_req_org_fk',
      references: { table: 'task_requirements', fields: ['organization_id', 'id'] },
      onDelete: 'CASCADE',
    });
    await queryInterface.addConstraint('requirement_responses', {
      fields: ['organization_id', 'recipient_employee_id'],
      type: 'foreign key',
      name: 'req_responses_emp_org_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'RESTRICT',
    });
    await queryInterface.addIndex('requirement_responses', ['organization_id', 'requirement_id'], {
      name: 'req_responses_org_req_idx',
    });

    // 4. requirement_attachments
    await queryInterface.createTable('requirement_attachments', {
      id: {
        type: Sequelize.UUID,
        primaryKey: true,
        allowNull: false,
        defaultValue: Sequelize.literal('gen_random_uuid()'),
      },
      organization_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      requirement_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      uploaded_by: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      storage_key: {
        type: Sequelize.TEXT,
        allowNull: false,
      },
      filename: {
        type: Sequelize.STRING(255),
        allowNull: false,
      },
      mime_type: {
        type: Sequelize.STRING(150),
        allowNull: false,
      },
      file_size: {
        type: Sequelize.BIGINT,
        allowNull: false,
        defaultValue: 0,
      },
      sha256_hash: {
        type: Sequelize.STRING(64),
        allowNull: false,
      },
      scan_status: {
        type: Sequelize.ENUM('pending', 'clean', 'infected', 'failed'),
        allowNull: false,
        defaultValue: 'clean',
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    });

    await queryInterface.addConstraint('requirement_attachments', {
      fields: ['organization_id', 'requirement_id'],
      type: 'foreign key',
      name: 'req_attachments_req_org_fk',
      references: { table: 'task_requirements', fields: ['organization_id', 'id'] },
      onDelete: 'CASCADE',
    });
    await queryInterface.addConstraint('requirement_attachments', {
      fields: ['organization_id', 'uploaded_by'],
      type: 'foreign key',
      name: 'req_attachments_uploader_org_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'RESTRICT',
    });

    // 5. task_waiting_periods (tracks dependency waiting duration linked to requirements)
    await queryInterface.createTable('task_waiting_periods', {
      id: {
        type: Sequelize.UUID,
        primaryKey: true,
        allowNull: false,
        defaultValue: Sequelize.literal('gen_random_uuid()'),
      },
      organization_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      task_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      requirement_id: {
        type: Sequelize.UUID,
        allowNull: true,
      },
      started_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
      ended_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      reason: {
        type: Sequelize.TEXT,
        allowNull: true,
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
      updated_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    });

    await queryInterface.addConstraint('task_waiting_periods', {
      fields: ['organization_id', 'task_id'],
      type: 'foreign key',
      name: 'task_waiting_task_org_fk',
      references: { table: 'tasks', fields: ['organization_id', 'id'] },
      onDelete: 'CASCADE',
    });
    await queryInterface.addConstraint('task_waiting_periods', {
      fields: ['organization_id', 'requirement_id'],
      type: 'foreign key',
      name: 'task_waiting_req_org_fk',
      references: { table: 'task_requirements', fields: ['organization_id', 'id'] },
      onDelete: 'CASCADE',
    });
    await queryInterface.addIndex('task_waiting_periods', ['organization_id', 'task_id', 'ended_at'], {
      name: 'task_waiting_periods_org_task_open_idx',
    });

    // Enable Row-Level Security
    await queryInterface.sequelize.query(`
      ALTER TABLE task_requirements ENABLE ROW LEVEL SECURITY;
      ALTER TABLE requirement_recipients ENABLE ROW LEVEL SECURITY;
      ALTER TABLE requirement_responses ENABLE ROW LEVEL SECURITY;
      ALTER TABLE requirement_attachments ENABLE ROW LEVEL SECURITY;
      ALTER TABLE task_waiting_periods ENABLE ROW LEVEL SECURITY;

      CREATE POLICY task_requirements_tenant_isolation ON task_requirements
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      CREATE POLICY requirement_recipients_tenant_isolation ON requirement_recipients
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      CREATE POLICY requirement_responses_tenant_isolation ON requirement_responses
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      CREATE POLICY requirement_attachments_tenant_isolation ON requirement_attachments
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      CREATE POLICY task_waiting_periods_tenant_isolation ON task_waiting_periods
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO wm_app_user;
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO wm_app_user;
    `);
  },

  async down(queryInterface) {
    await queryInterface.dropTable('task_waiting_periods');
    await queryInterface.dropTable('requirement_attachments');
    await queryInterface.dropTable('requirement_responses');
    await queryInterface.dropTable('requirement_recipients');
    await queryInterface.dropTable('task_requirements');

    await queryInterface.sequelize.query(`
      DROP TYPE IF EXISTS enum_task_requirements_request_type;
      DROP TYPE IF EXISTS enum_task_requirements_status;
      DROP TYPE IF EXISTS enum_task_requirements_priority;
      DROP TYPE IF EXISTS enum_requirement_recipients_status;
      DROP TYPE IF EXISTS enum_requirement_responses_response_type;
      DROP TYPE IF EXISTS enum_requirement_attachments_scan_status;
    `);
  },
};
