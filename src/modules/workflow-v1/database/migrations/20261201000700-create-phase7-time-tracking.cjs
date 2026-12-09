'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    // 1. task_time_entries
    await queryInterface.createTable('task_time_entries', {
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
      employee_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      entry_type: {
        type: Sequelize.ENUM('timer', 'manual'),
        allowNull: false,
      },
      started_at: {
        type: Sequelize.DATE,
        allowNull: false,
      },
      ended_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      duration_minutes: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
      },
      notes: {
        type: Sequelize.TEXT,
        allowNull: true,
      },
      is_billable: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: true,
      },
      status: {
        type: Sequelize.ENUM('running', 'stopped', 'corrected'),
        allowNull: false,
        defaultValue: 'running',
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

    await queryInterface.addConstraint('task_time_entries', {
      fields: ['organization_id', 'id'],
      type: 'unique',
      name: 'task_time_entries_org_id_uq',
    });
    await queryInterface.addConstraint('task_time_entries', {
      fields: ['organization_id', 'task_id'],
      type: 'foreign key',
      name: 'task_time_entries_task_org_fk',
      references: { table: 'tasks', fields: ['organization_id', 'id'] },
      onDelete: 'CASCADE',
    });
    await queryInterface.addConstraint('task_time_entries', {
      fields: ['organization_id', 'employee_id'],
      type: 'foreign key',
      name: 'task_time_entries_emp_org_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'RESTRICT',
    });

    await queryInterface.sequelize.query(`
      ALTER TABLE task_time_entries
        ADD CONSTRAINT task_time_entries_duration_nonneg_chk CHECK (duration_minutes >= 0);
    `);

    await queryInterface.addIndex('task_time_entries', ['organization_id', 'task_id', 'started_at'], {
      name: 'task_time_entries_org_task_start_idx',
    });
    await queryInterface.addIndex('task_time_entries', ['organization_id', 'employee_id', 'status'], {
      name: 'task_time_entries_org_emp_status_idx',
    });

    // 2. task_time_entry_audits
    await queryInterface.createTable('task_time_entry_audits', {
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
      time_entry_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      changed_by: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      previous_started_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      new_started_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      previous_ended_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      new_ended_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      previous_duration_minutes: {
        type: Sequelize.INTEGER,
        allowNull: true,
      },
      new_duration_minutes: {
        type: Sequelize.INTEGER,
        allowNull: false,
      },
      reason: {
        type: Sequelize.TEXT,
        allowNull: false,
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    });

    await queryInterface.addConstraint('task_time_entry_audits', {
      fields: ['organization_id', 'time_entry_id'],
      type: 'foreign key',
      name: 'time_entry_audits_entry_org_fk',
      references: { table: 'task_time_entries', fields: ['organization_id', 'id'] },
      onDelete: 'CASCADE',
    });
    await queryInterface.addConstraint('task_time_entry_audits', {
      fields: ['organization_id', 'changed_by'],
      type: 'foreign key',
      name: 'time_entry_audits_changer_org_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'RESTRICT',
    });
    await queryInterface.addIndex('task_time_entry_audits', ['organization_id', 'time_entry_id', 'created_at'], {
      name: 'time_entry_audits_org_entry_created_idx',
    });

    // Enable Row-Level Security
    await queryInterface.sequelize.query(`
      ALTER TABLE task_time_entries ENABLE ROW LEVEL SECURITY;
      ALTER TABLE task_time_entry_audits ENABLE ROW LEVEL SECURITY;

      CREATE POLICY task_time_entries_tenant_isolation ON task_time_entries
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      CREATE POLICY task_time_entry_audits_tenant_isolation ON task_time_entry_audits
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO wm_app_user;
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO wm_app_user;
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`
      DROP POLICY IF EXISTS task_time_entry_audits_tenant_isolation ON task_time_entry_audits;
      DROP POLICY IF EXISTS task_time_entries_tenant_isolation ON task_time_entries;
    `);

    await queryInterface.dropTable('task_time_entry_audits');
    await queryInterface.dropTable('task_time_entries');

    await queryInterface.sequelize.query(`
      DROP TYPE IF EXISTS enum_task_time_entries_status;
      DROP TYPE IF EXISTS enum_task_time_entries_entry_type;
    `);
  },
};
