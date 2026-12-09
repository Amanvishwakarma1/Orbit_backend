import { DataTypes } from '#sequelize';

export function initFileVersionModel(sequelize) {
  return sequelize.define(
    'FileVersion',
    {
      id: {
        type: DataTypes.UUID,
        primaryKey: true,
        defaultValue: DataTypes.UUIDV4,
      },
      organization_id: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      task_file_id: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      version_number: {
        type: DataTypes.INTEGER,
        allowNull: false,
      },
      storage_key: {
        type: DataTypes.STRING(500),
        allowNull: false,
        unique: true,
      },
      original_filename: {
        type: DataTypes.STRING(255),
        allowNull: false,
      },
      mime_type: {
        type: DataTypes.STRING(150),
        allowNull: false,
      },
      file_size: {
        type: DataTypes.BIGINT,
        allowNull: false,
      },
      sha256_hash: {
        type: DataTypes.STRING(64),
        allowNull: false,
      },
      scan_status: {
        type: DataTypes.ENUM('pending', 'clean', 'infected', 'failed'),
        allowNull: false,
        defaultValue: 'pending',
      },
      scan_detail: {
        type: DataTypes.STRING(255),
        allowNull: true,
      },
      uploaded_by: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      uploaded_at: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW,
      },
      change_description: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
      source_folder_path: {
        type: DataTypes.STRING(500),
        allowNull: true,
      },
      seen_by_employee_ids: {
        type: DataTypes.JSONB,
        allowNull: false,
        defaultValue: [],
      },
    },
    {
      tableName: 'file_versions',
      underscored: true,
      timestamps: false,
    }
  );
}
