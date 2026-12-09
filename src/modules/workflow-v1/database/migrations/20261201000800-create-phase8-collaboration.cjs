'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    // 1. task_comments
    await queryInterface.createTable('task_comments', {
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
      author_employee_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      parent_comment_id: {
        type: Sequelize.UUID,
        allowNull: true,
      },
      body: {
        type: Sequelize.TEXT,
        allowNull: false,
      },
      mentions: {
        type: Sequelize.JSONB,
        allowNull: false,
        defaultValue: [],
      },
      edited_at: {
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

    await queryInterface.addConstraint('task_comments', {
      fields: ['organization_id', 'id'],
      type: 'unique',
      name: 'task_comments_org_id_uq',
    });
    await queryInterface.addConstraint('task_comments', {
      fields: ['organization_id', 'task_id'],
      type: 'foreign key',
      name: 'task_comments_task_org_fk',
      references: { table: 'tasks', fields: ['organization_id', 'id'] },
      onDelete: 'CASCADE',
    });
    await queryInterface.addConstraint('task_comments', {
      fields: ['organization_id', 'author_employee_id'],
      type: 'foreign key',
      name: 'task_comments_author_org_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'RESTRICT',
    });
    await queryInterface.addConstraint('task_comments', {
      fields: ['organization_id', 'parent_comment_id'],
      type: 'foreign key',
      name: 'task_comments_parent_org_fk',
      references: { table: 'task_comments', fields: ['organization_id', 'id'] },
      onDelete: 'SET NULL',
    });
    await queryInterface.addIndex('task_comments', ['organization_id', 'task_id', 'created_at'], {
      name: 'task_comments_org_task_created_idx',
    });

    // 2. task_activities
    await queryInterface.createTable('task_activities', {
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
      actor_employee_id: {
        type: Sequelize.UUID,
        allowNull: true,
      },
      activity_type: {
        type: Sequelize.STRING(80),
        allowNull: false,
      },
      entity_type: {
        type: Sequelize.STRING(60),
        allowNull: true,
      },
      entity_id: {
        type: Sequelize.UUID,
        allowNull: true,
      },
      summary: {
        type: Sequelize.TEXT,
        allowNull: false,
      },
      metadata: {
        type: Sequelize.JSONB,
        allowNull: false,
        defaultValue: {},
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    });

    await queryInterface.addConstraint('task_activities', {
      fields: ['organization_id', 'task_id'],
      type: 'foreign key',
      name: 'task_activities_task_org_fk',
      references: { table: 'tasks', fields: ['organization_id', 'id'] },
      onDelete: 'CASCADE',
    });
    await queryInterface.addConstraint('task_activities', {
      fields: ['organization_id', 'actor_employee_id'],
      type: 'foreign key',
      name: 'task_activities_actor_org_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'SET NULL',
    });
    await queryInterface.addIndex('task_activities', ['organization_id', 'task_id', 'created_at'], {
      name: 'task_activities_org_task_created_idx',
    });

    // 3. notifications
    await queryInterface.createTable('notifications', {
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
      recipient_user_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      recipient_employee_id: {
        type: Sequelize.UUID,
        allowNull: true,
      },
      event_type: {
        type: Sequelize.STRING(80),
        allowNull: false,
      },
      title: {
        type: Sequelize.STRING(250),
        allowNull: false,
      },
      body: {
        type: Sequelize.TEXT,
        allowNull: false,
      },
      resource_type: {
        type: Sequelize.STRING(60),
        allowNull: true,
      },
      resource_id: {
        type: Sequelize.UUID,
        allowNull: true,
      },
      action_url: {
        type: Sequelize.STRING(500),
        allowNull: true,
      },
      metadata: {
        type: Sequelize.JSONB,
        allowNull: false,
        defaultValue: {},
      },
      read_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    });

    await queryInterface.addConstraint('notifications', {
      fields: ['organization_id', 'recipient_user_id'],
      type: 'foreign key',
      name: 'notifications_member_org_fk',
      references: { table: 'organization_members', fields: ['organization_id', 'user_id'] },
      onDelete: 'CASCADE',
    });
    await queryInterface.addConstraint('notifications', {
      fields: ['organization_id', 'recipient_employee_id'],
      type: 'foreign key',
      name: 'notifications_emp_org_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'SET NULL',
    });
    await queryInterface.addIndex(
      'notifications',
      ['organization_id', 'recipient_user_id', 'read_at', 'created_at'],
      {
        name: 'notifications_org_user_read_created_idx',
      }
    );

    // 4. notification_preferences
    await queryInterface.createTable('notification_preferences', {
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
      user_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      in_app_enabled: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: true,
      },
      email_enabled: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: true,
      },
      muted_event_types: {
        type: Sequelize.JSONB,
        allowNull: false,
        defaultValue: [],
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

    await queryInterface.addConstraint('notification_preferences', {
      fields: ['organization_id', 'user_id'],
      type: 'unique',
      name: 'notification_preferences_org_user_uq',
    });
    await queryInterface.addConstraint('notification_preferences', {
      fields: ['organization_id', 'user_id'],
      type: 'foreign key',
      name: 'notification_preferences_member_org_fk',
      references: { table: 'organization_members', fields: ['organization_id', 'user_id'] },
      onDelete: 'CASCADE',
    });

    // Enable Row-Level Security
    await queryInterface.sequelize.query(`
      ALTER TABLE task_comments ENABLE ROW LEVEL SECURITY;
      ALTER TABLE task_activities ENABLE ROW LEVEL SECURITY;
      ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
      ALTER TABLE notification_preferences ENABLE ROW LEVEL SECURITY;

      CREATE POLICY task_comments_tenant_isolation ON task_comments
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      CREATE POLICY task_activities_tenant_isolation ON task_activities
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      CREATE POLICY notifications_tenant_isolation ON notifications
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      CREATE POLICY notification_preferences_tenant_isolation ON notification_preferences
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO wm_app_user;
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO wm_app_user;
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`
      DROP POLICY IF EXISTS notification_preferences_tenant_isolation ON notification_preferences;
      DROP POLICY IF EXISTS notifications_tenant_isolation ON notifications;
      DROP POLICY IF EXISTS task_activities_tenant_isolation ON task_activities;
      DROP POLICY IF EXISTS task_comments_tenant_isolation ON task_comments;
    `);

    await queryInterface.dropTable('notification_preferences');
    await queryInterface.dropTable('notifications');
    await queryInterface.dropTable('task_activities');
    await queryInterface.dropTable('task_comments');
  },
};
