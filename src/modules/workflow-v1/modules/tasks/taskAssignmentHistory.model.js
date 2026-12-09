import { DataTypes } from '#sequelize';

export function initTaskAssignmentHistoryModel(sequelize) {
  return sequelize.define(
    'TaskAssignmentHistory',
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
      previous_employee_id: {
        type: DataTypes.UUID,
        allowNull: true,
      },
      new_employee_id: {
        type: DataTypes.UUID,
        allowNull: true,
      },
      changed_by: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      reason: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
    },
    {
      tableName: 'task_assignment_history',
      underscored: true,
      timestamps: true,
      updatedAt: false,
    }
  );
}
