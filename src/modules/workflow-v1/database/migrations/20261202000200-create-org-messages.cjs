'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    // 1. org_messages — Organization-wide, Department, and Direct 1:1 chat messages
    await queryInterface.createTable('org_messages', {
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
      channel_type: {
        type: Sequelize.STRING(24),
        allowNull: false,
      },
      sender_employee_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      recipient_employee_id: {
        type: Sequelize.UUID,
        allowNull: true,
      },
      department_id: {
        type: Sequelize.UUID,
        allowNull: true,
      },
      reply_to_message_id: {
        type: Sequelize.UUID,
        allowNull: true,
      },
      body: {
        type: Sequelize.TEXT,
        allowNull: false,
        defaultValue: '',
      },
      attachment_key: {
        type: Sequelize.STRING(500),
        allowNull: true,
      },
      attachment_name: {
        type: Sequelize.STRING(255),
        allowNull: true,
      },
      attachment_mime: {
        type: Sequelize.STRING(120),
        allowNull: true,
      },
      attachment_size: {
        type: Sequelize.BIGINT,
        allowNull: true,
      },
      read_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      deleted_at: {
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

    await queryInterface.addConstraint('org_messages', {
      fields: ['organization_id', 'id'],
      type: 'unique',
      name: 'org_messages_org_id_uq',
    });
    await queryInterface.addConstraint('org_messages', {
      fields: ['organization_id', 'sender_employee_id'],
      type: 'foreign key',
      name: 'org_messages_sender_org_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'RESTRICT',
    });
    await queryInterface.addConstraint('org_messages', {
      fields: ['organization_id', 'recipient_employee_id'],
      type: 'foreign key',
      name: 'org_messages_recipient_org_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'SET NULL',
    });
    await queryInterface.addConstraint('org_messages', {
      fields: ['organization_id', 'department_id'],
      type: 'foreign key',
      name: 'org_messages_department_org_fk',
      references: { table: 'departments', fields: ['organization_id', 'id'] },
      onDelete: 'CASCADE',
    });
    await queryInterface.addConstraint('org_messages', {
      fields: ['organization_id', 'reply_to_message_id'],
      type: 'foreign key',
      name: 'org_messages_reply_org_fk',
      references: { table: 'org_messages', fields: ['organization_id', 'id'] },
      onDelete: 'SET NULL',
    });
    await queryInterface.sequelize.query(`
      ALTER TABLE org_messages
        ADD CONSTRAINT org_messages_channel_type_chk
        CHECK (channel_type IN ('direct', 'organization', 'department'));
    `);

    await queryInterface.addIndex('org_messages', ['organization_id', 'channel_type', 'created_at'], {
      name: 'org_messages_org_channel_created_idx',
    });
    await queryInterface.addIndex(
      'org_messages',
      ['organization_id', 'sender_employee_id', 'recipient_employee_id', 'created_at'],
      { name: 'org_messages_org_dm_created_idx' }
    );
    await queryInterface.addIndex('org_messages', ['organization_id', 'department_id', 'created_at'], {
      name: 'org_messages_org_dept_created_idx',
    });

    // 2. org_channel_reads — Persistent last-read cursor per employee per conversation
    await queryInterface.createTable('org_channel_reads', {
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
      employee_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      channel_key: {
        type: Sequelize.STRING(100),
        allowNull: false,
      },
      last_read_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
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

    await queryInterface.addConstraint('org_channel_reads', {
      fields: ['organization_id', 'employee_id', 'channel_key'],
      type: 'unique',
      name: 'org_channel_reads_org_emp_key_uq',
    });
    await queryInterface.addConstraint('org_channel_reads', {
      fields: ['organization_id', 'employee_id'],
      type: 'foreign key',
      name: 'org_channel_reads_emp_org_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'CASCADE',
    });

    // Row-Level Security & least-privilege grants
    await queryInterface.sequelize.query(`
      ALTER TABLE org_messages ENABLE ROW LEVEL SECURITY;
      ALTER TABLE org_channel_reads ENABLE ROW LEVEL SECURITY;

      CREATE POLICY org_messages_tenant_isolation ON org_messages
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      CREATE POLICY org_channel_reads_tenant_isolation ON org_channel_reads
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO wm_app_user;
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO wm_app_user;
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`
      DROP POLICY IF EXISTS org_channel_reads_tenant_isolation ON org_channel_reads;
      DROP POLICY IF EXISTS org_messages_tenant_isolation ON org_messages;
    `);
    await queryInterface.dropTable('org_channel_reads');
    await queryInterface.dropTable('org_messages');
  },
};
