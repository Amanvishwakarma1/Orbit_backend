'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    // 1. tasks
    await queryInterface.createTable('tasks', {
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
      task_number: {
        type: Sequelize.STRING(32),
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
      created_by: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      assigned_to: {
        type: Sequelize.UUID,
        allowNull: true,
      },
      department_id: {
        type: Sequelize.UUID,
        allowNull: true,
      },
      parent_task_id: {
        type: Sequelize.UUID,
        allowNull: true,
      },
      priority: {
        type: Sequelize.ENUM('low', 'medium', 'high', 'urgent'),
        allowNull: false,
        defaultValue: 'medium',
      },
      status: {
        type: Sequelize.ENUM(
          'assigned',
          'accepted',
          'in_progress',
          'blocked',
          'submitted',
          'under_review',
          'revision_requested',
          'completed',
          'cancelled'
        ),
        allowNull: false,
        defaultValue: 'assigned',
      },
      visibility: {
        type: Sequelize.ENUM('private', 'department', 'organization'),
        allowNull: false,
        defaultValue: 'private',
      },
      estimated_minutes: {
        type: Sequelize.INTEGER,
        allowNull: true,
      },
      start_date: {
        type: Sequelize.DATEONLY,
        allowNull: true,
      },
      due_date: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      progress: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
      },
      requires_approval: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: true,
      },
      completed_at: {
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
      deleted_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
    });

    await queryInterface.addConstraint('tasks', {
      fields: ['organization_id', 'id'],
      type: 'unique',
      name: 'tasks_org_id_uq',
    });
    await queryInterface.addConstraint('tasks', {
      fields: ['organization_id', 'task_number'],
      type: 'unique',
      name: 'tasks_org_number_uq',
    });
    await queryInterface.addConstraint('tasks', {
      fields: ['organization_id', 'created_by'],
      type: 'foreign key',
      name: 'tasks_created_by_org_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'RESTRICT',
    });
    await queryInterface.addConstraint('tasks', {
      fields: ['organization_id', 'assigned_to'],
      type: 'foreign key',
      name: 'tasks_assigned_to_org_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'SET NULL',
    });
    await queryInterface.addConstraint('tasks', {
      fields: ['organization_id', 'department_id'],
      type: 'foreign key',
      name: 'tasks_department_org_fk',
      references: { table: 'departments', fields: ['organization_id', 'id'] },
      onDelete: 'SET NULL',
    });
    await queryInterface.addConstraint('tasks', {
      fields: ['organization_id', 'parent_task_id'],
      type: 'foreign key',
      name: 'tasks_parent_task_org_fk',
      references: { table: 'tasks', fields: ['organization_id', 'id'] },
      onDelete: 'SET NULL',
    });

    await queryInterface.sequelize.query(
      'ALTER TABLE tasks ADD CONSTRAINT tasks_progress_bounds_chk CHECK (progress >= 0 AND progress <= 100);'
    );
    await queryInterface.addIndex('tasks', ['organization_id', 'assigned_to', 'status'], {
      name: 'tasks_org_assignee_status_idx',
    });
    await queryInterface.addIndex('tasks', ['organization_id', 'department_id', 'status'], {
      name: 'tasks_org_dept_status_idx',
    });
    await queryInterface.addIndex('tasks', ['organization_id', 'due_date'], {
      name: 'tasks_org_due_date_idx',
    });

    // 2. task_milestones
    await queryInterface.createTable('task_milestones', {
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
      title: {
        type: Sequelize.STRING(200),
        allowNull: false,
      },
      description: {
        type: Sequelize.TEXT,
        allowNull: true,
      },
      weight: {
        type: Sequelize.INTEGER,
        allowNull: false,
      },
      status: {
        type: Sequelize.ENUM('pending', 'in_progress', 'completed'),
        allowNull: false,
        defaultValue: 'pending',
      },
      sequence: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 1,
      },
      due_date: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      completed_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      completed_by: {
        type: Sequelize.UUID,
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

    await queryInterface.addConstraint('task_milestones', {
      fields: ['organization_id', 'id'],
      type: 'unique',
      name: 'task_milestones_org_id_uq',
    });
    await queryInterface.addConstraint('task_milestones', {
      fields: ['organization_id', 'task_id'],
      type: 'foreign key',
      name: 'task_milestones_task_org_fk',
      references: { table: 'tasks', fields: ['organization_id', 'id'] },
      onDelete: 'CASCADE',
    });
    await queryInterface.addConstraint('task_milestones', {
      fields: ['organization_id', 'completed_by'],
      type: 'foreign key',
      name: 'task_milestones_completed_by_org_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'SET NULL',
    });
    await queryInterface.sequelize.query(
      'ALTER TABLE task_milestones ADD CONSTRAINT task_milestones_weight_chk CHECK (weight >= 1 AND weight <= 100);'
    );
    await queryInterface.addIndex('task_milestones', ['organization_id', 'task_id', 'sequence'], {
      name: 'task_milestones_org_task_seq_idx',
    });

    // 3. task_assignment_history
    await queryInterface.createTable('task_assignment_history', {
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
      previous_employee_id: {
        type: Sequelize.UUID,
        allowNull: true,
      },
      new_employee_id: {
        type: Sequelize.UUID,
        allowNull: true,
      },
      changed_by: {
        type: Sequelize.UUID,
        allowNull: false,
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
    });

    await queryInterface.addConstraint('task_assignment_history', {
      fields: ['organization_id', 'task_id'],
      type: 'foreign key',
      name: 'task_assign_hist_task_org_fk',
      references: { table: 'tasks', fields: ['organization_id', 'id'] },
      onDelete: 'CASCADE',
    });
    await queryInterface.addConstraint('task_assignment_history', {
      fields: ['organization_id', 'previous_employee_id'],
      type: 'foreign key',
      name: 'task_assign_hist_prev_emp_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'SET NULL',
    });
    await queryInterface.addConstraint('task_assignment_history', {
      fields: ['organization_id', 'new_employee_id'],
      type: 'foreign key',
      name: 'task_assign_hist_new_emp_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'SET NULL',
    });
    await queryInterface.addConstraint('task_assignment_history', {
      fields: ['organization_id', 'changed_by'],
      type: 'foreign key',
      name: 'task_assign_hist_changed_by_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'RESTRICT',
    });
    await queryInterface.addIndex('task_assignment_history', ['organization_id', 'task_id'], {
      name: 'task_assignment_history_org_task_idx',
    });

    // 4. task_approvals
    await queryInterface.createTable('task_approvals', {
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
      reviewer_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      status: {
        type: Sequelize.ENUM('approved', 'revision_requested', 'rejected'),
        allowNull: false,
      },
      comments: {
        type: Sequelize.TEXT,
        allowNull: true,
      },
      reviewed_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    });

    await queryInterface.addConstraint('task_approvals', {
      fields: ['organization_id', 'task_id'],
      type: 'foreign key',
      name: 'task_approvals_task_org_fk',
      references: { table: 'tasks', fields: ['organization_id', 'id'] },
      onDelete: 'CASCADE',
    });
    await queryInterface.addConstraint('task_approvals', {
      fields: ['organization_id', 'reviewer_id'],
      type: 'foreign key',
      name: 'task_approvals_reviewer_org_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'RESTRICT',
    });
    await queryInterface.addIndex('task_approvals', ['organization_id', 'task_id'], {
      name: 'task_approvals_org_task_idx',
    });

    // Enable Row-Level Security
    await queryInterface.sequelize.query(`
      ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
      ALTER TABLE task_milestones ENABLE ROW LEVEL SECURITY;
      ALTER TABLE task_assignment_history ENABLE ROW LEVEL SECURITY;
      ALTER TABLE task_approvals ENABLE ROW LEVEL SECURITY;

      CREATE POLICY tasks_tenant_isolation ON tasks
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      CREATE POLICY task_milestones_tenant_isolation ON task_milestones
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      CREATE POLICY task_assignment_history_tenant_isolation ON task_assignment_history
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      CREATE POLICY task_approvals_tenant_isolation ON task_approvals
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO wm_app_user;
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO wm_app_user;
    `);
  },

  async down(queryInterface) {
    await queryInterface.dropTable('task_approvals');
    await queryInterface.dropTable('task_assignment_history');
    await queryInterface.dropTable('task_milestones');
    await queryInterface.dropTable('tasks');

    await queryInterface.sequelize.query(`
      DROP TYPE IF EXISTS enum_tasks_priority;
      DROP TYPE IF EXISTS enum_tasks_status;
      DROP TYPE IF EXISTS enum_tasks_visibility;
      DROP TYPE IF EXISTS enum_task_milestones_status;
      DROP TYPE IF EXISTS enum_task_approvals_status;
    `);
  },
};
