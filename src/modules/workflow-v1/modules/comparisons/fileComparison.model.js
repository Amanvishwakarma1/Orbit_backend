import { DataTypes } from '#sequelize';

export function initFileComparisonModel(sequelize) {
  return sequelize.define(
    'FileComparison',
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
      task_id: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      task_file_id: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      comparison_type: {
        type: DataTypes.ENUM('reference_vs_latest', 'previous_vs_latest', 'custom'),
        allowNull: false,
      },
      source_version_id: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      target_version_id: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      requested_by: {
        type: DataTypes.UUID,
        allowNull: true,
      },
      engine_used: {
        type: DataTypes.STRING(60),
        allowNull: true,
      },
      status: {
        type: DataTypes.ENUM('queued', 'processing', 'completed', 'failed'),
        allowNull: false,
        defaultValue: 'queued',
      },
      added_count: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
      },
      removed_count: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
      },
      modified_count: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
      },
      summary: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
      result_json: {
        type: DataTypes.JSONB,
        allowNull: true,
      },
      error_message: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
      started_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
      completed_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
    },
    {
      tableName: 'file_comparisons',
      underscored: true,
      timestamps: true,
    }
  );
}
