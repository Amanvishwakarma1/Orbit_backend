import { DataTypes } from '#sequelize';

export function initOrganizationSettingsModel(sequelize) {
  return sequelize.define(
    'OrganizationSettings',
    {
      id: {
        type: DataTypes.UUID,
        primaryKey: true,
        defaultValue: DataTypes.UUIDV4,
      },
      organization_id: {
        type: DataTypes.UUID,
        allowNull: false,
        unique: true,
      },
      require_email_verification: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: true,
      },
      allow_overlapping_time_entries: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      max_file_size_bytes: {
        type: DataTypes.BIGINT,
        allowNull: false,
        defaultValue: 52428800,
      },
      allowed_mime_types: {
        type: DataTypes.JSONB,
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
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: true,
      },
      default_task_requires_approval: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: true,
      },
      working_hours_per_day: {
        type: DataTypes.DECIMAL(4, 2),
        allowNull: false,
        defaultValue: 8.0,
      },
      timezone: {
        type: DataTypes.STRING(64),
        allowNull: false,
        defaultValue: 'UTC',
      },
    },
    {
      tableName: 'organization_settings',
      underscored: true,
      timestamps: true,
    }
  );
}
