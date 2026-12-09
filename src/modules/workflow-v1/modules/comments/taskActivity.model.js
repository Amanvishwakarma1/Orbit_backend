import { DataTypes } from '#sequelize';

export function initTaskActivityModel(sequelize) {
  return sequelize.define(
    'TaskActivity',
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
      actor_employee_id: {
        type: DataTypes.UUID,
        allowNull: true,
      },
      activity_type: {
        type: DataTypes.STRING(80),
        allowNull: false,
      },
      entity_type: {
        type: DataTypes.STRING(60),
        allowNull: true,
      },
      entity_id: {
        type: DataTypes.UUID,
        allowNull: true,
      },
      summary: {
        type: DataTypes.TEXT,
        allowNull: false,
      },
      metadata: {
        type: DataTypes.JSONB,
        allowNull: false,
        defaultValue: {},
      },
    },
    {
      tableName: 'task_activities',
      underscored: true,
      timestamps: true,
      updatedAt: false,
    }
  );
}
