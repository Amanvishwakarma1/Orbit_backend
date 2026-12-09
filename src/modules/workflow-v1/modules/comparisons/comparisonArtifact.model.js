import { DataTypes } from '#sequelize';

export function initComparisonArtifactModel(sequelize) {
  return sequelize.define(
    'ComparisonArtifact',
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
      comparison_id: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      artifact_type: {
        type: DataTypes.STRING(60),
        allowNull: false,
      },
      storage_key: {
        type: DataTypes.STRING(500),
        allowNull: false,
        unique: true,
      },
      mime_type: {
        type: DataTypes.STRING(150),
        allowNull: false,
      },
      file_size: {
        type: DataTypes.BIGINT,
        allowNull: false,
        defaultValue: 0,
      },
      metadata: {
        type: DataTypes.JSONB,
        allowNull: true,
      },
    },
    {
      tableName: 'comparison_artifacts',
      underscored: true,
      timestamps: true,
      updatedAt: false,
    }
  );
}
