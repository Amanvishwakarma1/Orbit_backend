import { DataTypes } from '#sequelize';

export function initTaskWaitingPeriodModel(sequelize) {
  return sequelize.define(
    'TaskWaitingPeriod',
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
      requirement_id: {
        type: DataTypes.UUID,
        allowNull: true,
      },
      started_at: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW,
      },
      ended_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
      reason: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
    },
    {
      tableName: 'task_waiting_periods',
      underscored: true,
      timestamps: true,
    }
  );
}
