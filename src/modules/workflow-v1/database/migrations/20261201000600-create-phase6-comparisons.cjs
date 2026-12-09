'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    // 1. file_comparisons
    await queryInterface.createTable('file_comparisons', {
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
      task_file_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      comparison_type: {
        type: Sequelize.ENUM('reference_vs_latest', 'previous_vs_latest', 'custom'),
        allowNull: false,
      },
      source_version_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      target_version_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      requested_by: {
        type: Sequelize.UUID,
        allowNull: true,
      },
      engine_used: {
        type: Sequelize.STRING(60),
        allowNull: true,
      },
      status: {
        type: Sequelize.ENUM('queued', 'processing', 'completed', 'failed'),
        allowNull: false,
        defaultValue: 'queued',
      },
      added_count: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
      },
      removed_count: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
      },
      modified_count: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
      },
      summary: {
        type: Sequelize.TEXT,
        allowNull: true,
      },
      result_json: {
        type: Sequelize.JSONB,
        allowNull: true,
      },
      error_message: {
        type: Sequelize.TEXT,
        allowNull: true,
      },
      started_at: {
        type: Sequelize.DATE,
        allowNull: true,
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
    });

    await queryInterface.addConstraint('file_comparisons', {
      fields: ['organization_id', 'id'],
      type: 'unique',
      name: 'file_comparisons_org_id_uq',
    });
    await queryInterface.addConstraint('file_comparisons', {
      fields: ['organization_id', 'task_id'],
      type: 'foreign key',
      name: 'file_comparisons_task_org_fk',
      references: { table: 'tasks', fields: ['organization_id', 'id'] },
      onDelete: 'CASCADE',
    });
    await queryInterface.addConstraint('file_comparisons', {
      fields: ['organization_id', 'task_file_id'],
      type: 'foreign key',
      name: 'file_comparisons_task_file_org_fk',
      references: { table: 'task_files', fields: ['organization_id', 'id'] },
      onDelete: 'CASCADE',
    });
    await queryInterface.addConstraint('file_comparisons', {
      fields: ['organization_id', 'source_version_id'],
      type: 'foreign key',
      name: 'file_comparisons_source_ver_org_fk',
      references: { table: 'file_versions', fields: ['organization_id', 'id'] },
      onDelete: 'RESTRICT',
    });
    await queryInterface.addConstraint('file_comparisons', {
      fields: ['organization_id', 'target_version_id'],
      type: 'foreign key',
      name: 'file_comparisons_target_ver_org_fk',
      references: { table: 'file_versions', fields: ['organization_id', 'id'] },
      onDelete: 'RESTRICT',
    });
    await queryInterface.addConstraint('file_comparisons', {
      fields: ['organization_id', 'requested_by'],
      type: 'foreign key',
      name: 'file_comparisons_requester_org_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'SET NULL',
    });

    await queryInterface.addIndex('file_comparisons', ['organization_id', 'task_id', 'created_at'], {
      name: 'file_comparisons_org_task_created_idx',
    });
    await queryInterface.addIndex(
      'file_comparisons',
      ['organization_id', 'target_version_id', 'comparison_type'],
      {
        name: 'file_comparisons_org_target_type_idx',
      }
    );

    // 2. comparison_artifacts
    await queryInterface.createTable('comparison_artifacts', {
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
      comparison_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      artifact_type: {
        type: Sequelize.STRING(60),
        allowNull: false,
      },
      storage_key: {
        type: Sequelize.STRING(500),
        allowNull: false,
        unique: true,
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
      metadata: {
        type: Sequelize.JSONB,
        allowNull: true,
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    });

    await queryInterface.addConstraint('comparison_artifacts', {
      fields: ['organization_id', 'comparison_id'],
      type: 'foreign key',
      name: 'comparison_artifacts_comp_org_fk',
      references: { table: 'file_comparisons', fields: ['organization_id', 'id'] },
      onDelete: 'CASCADE',
    });
    await queryInterface.addIndex('comparison_artifacts', ['organization_id', 'comparison_id'], {
      name: 'comparison_artifacts_org_comp_idx',
    });

    // Enable Row-Level Security
    await queryInterface.sequelize.query(`
      ALTER TABLE file_comparisons ENABLE ROW LEVEL SECURITY;
      ALTER TABLE comparison_artifacts ENABLE ROW LEVEL SECURITY;

      CREATE POLICY file_comparisons_tenant_isolation ON file_comparisons
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      CREATE POLICY comparison_artifacts_tenant_isolation ON comparison_artifacts
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO wm_app_user;
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO wm_app_user;
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`
      DROP POLICY IF EXISTS comparison_artifacts_tenant_isolation ON comparison_artifacts;
      DROP POLICY IF EXISTS file_comparisons_tenant_isolation ON file_comparisons;
    `);

    await queryInterface.dropTable('comparison_artifacts');
    await queryInterface.dropTable('file_comparisons');

    await queryInterface.sequelize.query(`
      DROP TYPE IF EXISTS enum_file_comparisons_status;
      DROP TYPE IF EXISTS enum_file_comparisons_comparison_type;
    `);
  },
};
