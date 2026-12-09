'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.query('CREATE EXTENSION IF NOT EXISTS pgcrypto;');

    // 1. organizations
    await queryInterface.createTable('organizations', {
      id: {
        type: Sequelize.UUID,
        primaryKey: true,
        allowNull: false,
        defaultValue: Sequelize.literal('gen_random_uuid()'),
      },
      name: {
        type: Sequelize.STRING(150),
        allowNull: false,
      },
      slug: {
        type: Sequelize.STRING(120),
        allowNull: false,
        unique: true,
      },
      email: {
        type: Sequelize.STRING(255),
        allowNull: false,
      },
      phone: {
        type: Sequelize.STRING(40),
        allowNull: true,
      },
      logo_url: {
        type: Sequelize.TEXT,
        allowNull: true,
      },
      address: {
        type: Sequelize.TEXT,
        allowNull: true,
      },
      status: {
        type: Sequelize.ENUM('active', 'suspended', 'inactive'),
        allowNull: false,
        defaultValue: 'active',
      },
      subscription_plan: {
        type: Sequelize.ENUM('standard', 'pro', 'enterprise'),
        allowNull: false,
        defaultValue: 'standard',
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

    // 2. organization_settings
    await queryInterface.createTable('organization_settings', {
      id: {
        type: Sequelize.UUID,
        primaryKey: true,
        allowNull: false,
        defaultValue: Sequelize.literal('gen_random_uuid()'),
      },
      organization_id: {
        type: Sequelize.UUID,
        allowNull: false,
        unique: true,
        references: { model: 'organizations', key: 'id' },
        onDelete: 'CASCADE',
      },
      require_email_verification: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: true,
      },
      allow_overlapping_time_entries: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      max_file_size_bytes: {
        type: Sequelize.BIGINT,
        allowNull: false,
        defaultValue: 52428800,
      },
      allowed_mime_types: {
        type: Sequelize.JSONB,
        allowNull: false,
        defaultValue: [
          'application/pdf',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'text/plain',
          'image/png',
          'image/jpeg',
        ],
      },
      auto_run_comparisons: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: true,
      },
      default_task_requires_approval: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: true,
      },
      working_hours_per_day: {
        type: Sequelize.DECIMAL(4, 2),
        allowNull: false,
        defaultValue: 8.0,
      },
      timezone: {
        type: Sequelize.STRING(64),
        allowNull: false,
        defaultValue: 'UTC',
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

    // 3. users (global identity across multiple organizations)
    await queryInterface.createTable('users', {
      id: {
        type: Sequelize.UUID,
        primaryKey: true,
        allowNull: false,
        defaultValue: Sequelize.literal('gen_random_uuid()'),
      },
      name: {
        type: Sequelize.STRING(150),
        allowNull: false,
      },
      email: {
        type: Sequelize.STRING(255),
        allowNull: false,
      },
      password_hash: {
        type: Sequelize.TEXT,
        allowNull: false,
      },
      phone: {
        type: Sequelize.STRING(40),
        allowNull: true,
      },
      profile_image: {
        type: Sequelize.TEXT,
        allowNull: true,
      },
      status: {
        type: Sequelize.ENUM('pending_verification', 'active', 'disabled'),
        allowNull: false,
        defaultValue: 'pending_verification',
      },
      email_verified_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      last_login_at: {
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

    await queryInterface.sequelize.query(
      'CREATE UNIQUE INDEX users_email_lower_uq ON users (LOWER(email));'
    );

    // 4. organization_members
    await queryInterface.createTable('organization_members', {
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
        references: { model: 'users', key: 'id' },
        onDelete: 'CASCADE',
      },
      role: {
        type: Sequelize.ENUM(
          'organization_owner',
          'organization_admin',
          'department_manager',
          'line_manager',
          'employee'
        ),
        allowNull: false,
        defaultValue: 'employee',
      },
      status: {
        type: Sequelize.ENUM('active', 'invited', 'suspended', 'removed'),
        allowNull: false,
        defaultValue: 'active',
      },
      joined_at: {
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

    await queryInterface.addConstraint('organization_members', {
      fields: ['organization_id', 'user_id'],
      type: 'unique',
      name: 'organization_members_org_user_uq',
    });
    await queryInterface.addConstraint('organization_members', {
      fields: ['organization_id', 'id'],
      type: 'unique',
      name: 'organization_members_org_id_uq',
    });
    await queryInterface.addIndex('organization_members', ['user_id', 'status'], {
      name: 'organization_members_user_status_idx',
    });

    // 5. organization_invitations
    await queryInterface.createTable('organization_invitations', {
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
      email: {
        type: Sequelize.STRING(255),
        allowNull: false,
      },
      invited_by_user_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      role: {
        type: Sequelize.ENUM(
          'organization_owner',
          'organization_admin',
          'department_manager',
          'line_manager',
          'employee'
        ),
        allowNull: false,
        defaultValue: 'employee',
      },
      designation: {
        type: Sequelize.STRING(120),
        allowNull: true,
      },
      token_hash: {
        type: Sequelize.STRING(64),
        allowNull: false,
        unique: true,
      },
      status: {
        type: Sequelize.ENUM('pending', 'accepted', 'revoked', 'expired'),
        allowNull: false,
        defaultValue: 'pending',
      },
      expires_at: {
        type: Sequelize.DATE,
        allowNull: false,
      },
      accepted_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      accepted_by_user_id: {
        type: Sequelize.UUID,
        allowNull: true,
        references: { model: 'users', key: 'id' },
        onDelete: 'SET NULL',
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

    // Composite FK ensures inviter belongs to the same organization
    await queryInterface.addConstraint('organization_invitations', {
      fields: ['organization_id', 'invited_by_user_id'],
      type: 'foreign key',
      name: 'organization_invitations_inviter_org_fk',
      references: {
        table: 'organization_members',
        fields: ['organization_id', 'user_id'],
      },
      onDelete: 'RESTRICT',
    });
    await queryInterface.addIndex('organization_invitations', ['organization_id', 'status'], {
      name: 'organization_invitations_org_status_idx',
    });
    await queryInterface.sequelize.query(
      "CREATE UNIQUE INDEX organization_invitations_pending_org_email_uq ON organization_invitations (organization_id, LOWER(email)) WHERE status = 'pending';"
    );

    // 6. user_sessions
    await queryInterface.createTable('user_sessions', {
      id: {
        type: Sequelize.UUID,
        primaryKey: true,
        allowNull: false,
        defaultValue: Sequelize.literal('gen_random_uuid()'),
      },
      user_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      organization_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      refresh_token_hash: {
        type: Sequelize.STRING(64),
        allowNull: false,
        unique: true,
      },
      token_family_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      ip_address: {
        type: Sequelize.STRING(64),
        allowNull: true,
      },
      user_agent: {
        type: Sequelize.TEXT,
        allowNull: true,
      },
      expires_at: {
        type: Sequelize.DATE,
        allowNull: false,
      },
      last_used_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      revoked_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      revoke_reason: {
        type: Sequelize.STRING(64),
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

    await queryInterface.addConstraint('user_sessions', {
      fields: ['organization_id', 'user_id'],
      type: 'foreign key',
      name: 'user_sessions_org_member_fk',
      references: {
        table: 'organization_members',
        fields: ['organization_id', 'user_id'],
      },
      onDelete: 'CASCADE',
    });
    await queryInterface.addIndex('user_sessions', ['user_id', 'organization_id'], {
      name: 'user_sessions_user_org_idx',
    });
    await queryInterface.addIndex('user_sessions', ['token_family_id'], {
      name: 'user_sessions_family_idx',
    });

    // 7. email_verification_tokens
    await queryInterface.createTable('email_verification_tokens', {
      id: {
        type: Sequelize.UUID,
        primaryKey: true,
        allowNull: false,
        defaultValue: Sequelize.literal('gen_random_uuid()'),
      },
      user_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onDelete: 'CASCADE',
      },
      token_hash: {
        type: Sequelize.STRING(64),
        allowNull: false,
        unique: true,
      },
      expires_at: {
        type: Sequelize.DATE,
        allowNull: false,
      },
      verified_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    });
    await queryInterface.addIndex('email_verification_tokens', ['user_id'], {
      name: 'email_verification_tokens_user_idx',
    });

    // 8. password_reset_tokens
    await queryInterface.createTable('password_reset_tokens', {
      id: {
        type: Sequelize.UUID,
        primaryKey: true,
        allowNull: false,
        defaultValue: Sequelize.literal('gen_random_uuid()'),
      },
      user_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onDelete: 'CASCADE',
      },
      token_hash: {
        type: Sequelize.STRING(64),
        allowNull: false,
        unique: true,
      },
      expires_at: {
        type: Sequelize.DATE,
        allowNull: false,
      },
      used_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    });
    await queryInterface.addIndex('password_reset_tokens', ['user_id'], {
      name: 'password_reset_tokens_user_idx',
    });

    // 9. audit_logs (security and administrative audit events)
    await queryInterface.createTable('audit_logs', {
      id: {
        type: Sequelize.UUID,
        primaryKey: true,
        allowNull: false,
        defaultValue: Sequelize.literal('gen_random_uuid()'),
      },
      organization_id: {
        type: Sequelize.UUID,
        allowNull: true,
        references: { model: 'organizations', key: 'id' },
        onDelete: 'CASCADE',
      },
      actor_user_id: {
        type: Sequelize.UUID,
        allowNull: true,
        references: { model: 'users', key: 'id' },
        onDelete: 'SET NULL',
      },
      action: {
        type: Sequelize.STRING(100),
        allowNull: false,
      },
      resource_type: {
        type: Sequelize.STRING(80),
        allowNull: false,
      },
      resource_id: {
        type: Sequelize.STRING(100),
        allowNull: true,
      },
      ip_address: {
        type: Sequelize.STRING(64),
        allowNull: true,
      },
      user_agent: {
        type: Sequelize.TEXT,
        allowNull: true,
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
    await queryInterface.addIndex('audit_logs', ['organization_id', 'created_at'], {
      name: 'audit_logs_org_created_idx',
    });

    // Enable PostgreSQL Row-Level Security on tenant-owned tables
    await queryInterface.sequelize.query(`
      ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
      ALTER TABLE organization_settings ENABLE ROW LEVEL SECURITY;
      ALTER TABLE organization_members ENABLE ROW LEVEL SECURITY;
      ALTER TABLE organization_invitations ENABLE ROW LEVEL SECURITY;
      ALTER TABLE user_sessions ENABLE ROW LEVEL SECURITY;
      ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

      -- organizations policies
      CREATE POLICY organizations_tenant_isolation ON organizations
        FOR SELECT
        USING (
          id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid
          OR id IN (
            SELECT organization_id FROM organization_members
            WHERE user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
              AND status = 'active'
          )
        );
      CREATE POLICY organizations_tenant_insert ON organizations
        FOR INSERT
        WITH CHECK (
          id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid
        );
      CREATE POLICY organizations_tenant_update ON organizations
        FOR UPDATE
        USING (id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      -- organization_settings policies
      CREATE POLICY org_settings_tenant_isolation ON organization_settings
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      -- organization_members policies
      CREATE POLICY org_members_isolation ON organization_members
        FOR SELECT
        USING (
          organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid
          OR user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
        );
      CREATE POLICY org_members_write ON organization_members
        FOR ALL
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      -- organization_invitations policies
      CREATE POLICY org_invitations_select ON organization_invitations
        FOR SELECT
        USING (
          organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid
          OR token_hash = NULLIF(current_setting('app.invitation_token_hash', true), '')
        );
      CREATE POLICY org_invitations_insert ON organization_invitations
        FOR INSERT
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);
      CREATE POLICY org_invitations_update ON organization_invitations
        FOR UPDATE
        USING (
          organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid
          OR token_hash = NULLIF(current_setting('app.invitation_token_hash', true), '')
        )
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);
      CREATE POLICY org_invitations_delete ON organization_invitations
        FOR DELETE
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      -- user_sessions policies
      CREATE POLICY user_sessions_select ON user_sessions
        FOR SELECT
        USING (
          organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid
          OR user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
          OR refresh_token_hash = NULLIF(current_setting('app.refresh_token_hash', true), '')
          OR token_family_id = NULLIF(current_setting('app.token_family_id', true), '')::uuid
        );
      CREATE POLICY user_sessions_insert ON user_sessions
        FOR INSERT
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);
      CREATE POLICY user_sessions_update ON user_sessions
        FOR UPDATE
        USING (
          organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid
          OR user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
          OR token_family_id = NULLIF(current_setting('app.token_family_id', true), '')::uuid
        )
        WITH CHECK (
          organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid
          OR user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
          OR token_family_id = NULLIF(current_setting('app.token_family_id', true), '')::uuid
        );

      -- audit_logs policies
      CREATE POLICY audit_logs_select ON audit_logs
        FOR SELECT
        USING (
          organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid
          OR (organization_id IS NULL AND actor_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
        );
      CREATE POLICY audit_logs_insert ON audit_logs
        FOR INSERT
        WITH CHECK (
          organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid
          OR organization_id IS NULL
        );

      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO wm_app_user;
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO wm_app_user;
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`
      DROP POLICY IF EXISTS organizations_tenant_isolation ON organizations;
      DROP POLICY IF EXISTS organizations_tenant_insert ON organizations;
      DROP POLICY IF EXISTS organizations_tenant_update ON organizations;
    `);
    await queryInterface.dropTable('audit_logs');
    await queryInterface.dropTable('password_reset_tokens');
    await queryInterface.dropTable('email_verification_tokens');
    await queryInterface.dropTable('user_sessions');
    await queryInterface.dropTable('organization_invitations');
    await queryInterface.dropTable('organization_members');
    await queryInterface.dropTable('users');
    await queryInterface.dropTable('organization_settings');
    await queryInterface.dropTable('organizations');

    await queryInterface.sequelize.query(`
      DROP TYPE IF EXISTS enum_organizations_status;
      DROP TYPE IF EXISTS enum_organizations_subscription_plan;
      DROP TYPE IF EXISTS enum_users_status;
      DROP TYPE IF EXISTS enum_organization_members_role;
      DROP TYPE IF EXISTS enum_organization_members_status;
      DROP TYPE IF EXISTS enum_organization_invitations_role;
      DROP TYPE IF EXISTS enum_organization_invitations_status;
    `);
  },
};
