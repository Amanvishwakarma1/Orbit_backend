'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('file_versions', 'source_folder_path', {
      type: Sequelize.STRING(500),
      allowNull: true,
    });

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
             AND NEW.source_folder_path IS NOT DISTINCT FROM OLD.source_folder_path
          THEN
            RETURN NEW;
          END IF;

          RAISE EXCEPTION 'file_versions records are immutable and cannot be updated';
        END IF;

        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
    `);
  },

  async down(queryInterface) {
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
    `);

    await queryInterface.removeColumn('file_versions', 'source_folder_path');
  },
};
