'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    // 1. task_files
    await queryInterface.createTable('task_files', {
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
      title: {
        type: Sequelize.STRING(250),
        allowNull: false,
      },
      category: {
        type: Sequelize.ENUM(
          'manager_reference',
          'employee_working',
          'supporting',
          'final_submission'
        ),
        allowNull: false,
        defaultValue: 'employee_working',
      },
      reference_version_id: {
        type: Sequelize.UUID,
        allowNull: true,
      },
      created_by: {
        type: Sequelize.UUID,
        allowNull: false,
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

    await queryInterface.addConstraint('task_files', {
      fields: ['organization_id', 'id'],
      type: 'unique',
      name: 'task_files_org_id_uq',
    });
    await queryInterface.addConstraint('task_files', {
      fields: ['organization_id', 'task_id'],
      type: 'foreign key',
      name: 'task_files_task_org_fk',
      references: { table: 'tasks', fields: ['organization_id', 'id'] },
      onDelete: 'CASCADE',
    });
    await queryInterface.addConstraint('task_files', {
      fields: ['organization_id', 'created_by'],
      type: 'foreign key',
      name: 'task_files_creator_org_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'RESTRICT',
    });
    await queryInterface.addIndex('task_files', ['organization_id', 'task_id', 'category'], {
      name: 'task_files_org_task_category_idx',
    });

    // 2. file_versions (immutable after malware scan resolves from pending)
    await queryInterface.createTable('file_versions', {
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
      task_file_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      version_number: {
        type: Sequelize.INTEGER,
        allowNull: false,
      },
      storage_key: {
        type: Sequelize.STRING(500),
        allowNull: false,
        unique: true,
      },
      original_filename: {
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
      },
      sha256_hash: {
        type: Sequelize.STRING(64),
        allowNull: false,
      },
      scan_status: {
        type: Sequelize.ENUM('pending', 'clean', 'infected', 'failed'),
        allowNull: false,
        defaultValue: 'pending',
      },
      scan_detail: {
        type: Sequelize.STRING(255),
        allowNull: true,
      },
      uploaded_by: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      uploaded_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
      change_description: {
        type: Sequelize.TEXT,
        allowNull: true,
      },
    });

    await queryInterface.addConstraint('file_versions', {
      fields: ['organization_id', 'id'],
      type: 'unique',
      name: 'file_versions_org_id_uq',
    });
    await queryInterface.addConstraint('file_versions', {
      fields: ['task_file_id', 'version_number'],
      type: 'unique',
      name: 'file_versions_task_file_ver_uq',
    });
    await queryInterface.addConstraint('file_versions', {
      fields: ['organization_id', 'task_file_id'],
      type: 'foreign key',
      name: 'file_versions_task_file_org_fk',
      references: { table: 'task_files', fields: ['organization_id', 'id'] },
      onDelete: 'RESTRICT',
    });
    await queryInterface.addConstraint('file_versions', {
      fields: ['organization_id', 'uploaded_by'],
      type: 'foreign key',
      name: 'file_versions_uploader_org_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'RESTRICT',
    });

    await queryInterface.sequelize.query(`
      ALTER TABLE file_versions
        ADD CONSTRAINT file_versions_version_positive_chk CHECK (version_number >= 1),
        ADD CONSTRAINT file_versions_size_positive_chk CHECK (file_size > 0),
        ADD CONSTRAINT file_versions_sha256_len_chk CHECK (char_length(sha256_hash) = 64);
    `);

    await queryInterface.addIndex('file_versions', ['organization_id', 'task_file_id', 'version_number'], {
      name: 'file_versions_org_file_ver_idx',
    });
    await queryInterface.addIndex('file_versions', ['organization_id', 'scan_status'], {
      name: 'file_versions_org_scan_status_idx',
    });

    // Cross-link reference_version_id safely within the same organization
    await queryInterface.addConstraint('task_files', {
      fields: ['organization_id', 'reference_version_id'],
      type: 'foreign key',
      name: 'task_files_reference_version_org_fk',
      references: { table: 'file_versions', fields: ['organization_id', 'id'] },
      onDelete: 'RESTRICT',
    });

    // Immutability trigger on file_versions: no deletes, and only scan_status/scan_detail may transition from pending
    await queryInterface.sequelize.query(`
      CREATE OR REPLACE FUNCTION prevent_file_version_mutation()
      RETURNS TRIGGER AS $$
      BEGIN
        IF TG_OP = 'DELETE' THEN
          RAISE EXCEPTION 'file_versions records are immutable and cannot be deleted';
        END IF;

        IF TG_OP = 'UPDATE' THEN
          IF OLD.scan_status = 'pending'
             AND NEW.id = OLD.id
             AND NEW.organization_id = OLD.organization_id
             AND NEW.task_file_id = OLD.task_file_id
             AND NEW.version_number = OLD.version_number
             AND NEW.storage_key = OLD.storage_key
             AND NEW.original_filename = OLD.original_filename
             AND NEW.mime_type = OLD.mime_type
             AND NEW.file_size = OLD.file_size
             AND NEW.sha256_hash = OLD.sha256_hash
             AND NEW.uploaded_by = OLD.uploaded_by
             AND NEW.uploaded_at = OLD.uploaded_at
             AND NEW.change_description IS NOT DISTINCT FROM OLD.change_description
          THEN
            RETURN NEW;
          END IF;

          RAISE EXCEPTION 'file_versions records are immutable and cannot be updated';
        END IF;

        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      CREATE TRIGGER file_versions_immutable_trg
        BEFORE UPDATE OR DELETE ON file_versions
        FOR EACH ROW
        EXECUTE FUNCTION prevent_file_version_mutation();
    `);

    // Enable Row-Level Security
    await queryInterface.sequelize.query(`
      ALTER TABLE task_files ENABLE ROW LEVEL SECURITY;
      ALTER TABLE file_versions ENABLE ROW LEVEL SECURITY;

      CREATE POLICY task_files_tenant_isolation ON task_files
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      CREATE POLICY file_versions_tenant_isolation ON file_versions
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO wm_app_user;
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO wm_app_user;
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`
      DROP TRIGGER IF EXISTS file_versions_immutable_trg ON file_versions;
      DROP FUNCTION IF EXISTS prevent_file_version_mutation();
      DROP POLICY IF EXISTS file_versions_tenant_isolation ON file_versions;
      DROP POLICY IF EXISTS task_files_tenant_isolation ON task_files;
    `);

    await queryInterface.removeConstraint('task_files', 'task_files_reference_version_org_fk');
    await queryInterface.dropTable('file_versions');
    await queryInterface.dropTable('task_files');

    await queryInterface.sequelize.query(`
      DROP TYPE IF EXISTS enum_file_versions_scan_status;
      DROP TYPE IF EXISTS enum_task_files_category;
    `);
  },
};
