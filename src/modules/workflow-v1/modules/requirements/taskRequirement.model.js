import { DataTypes } from '#sequelize';

export function initTaskRequirementModel(sequelize) {
  return sequelize.define(
    'TaskRequirement',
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
        allowNull: true,
      },
      requested_by: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      title: {
        type: DataTypes.STRING(250),
        allowNull: false,
      },
      description: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
      request_type: {
        type: DataTypes.ENUM('employee', 'department', 'manager'),
        allowNull: false,
      },
      target_department_id: {
        type: DataTypes.UUID,
        allowNull: true,
      },
      status: {
        type: DataTypes.ENUM(
          'pending',
          'accepted',
          'clarification_requested',
          'rejected',
          'fulfilled',
          'cancelled'
        ),
        allowNull: false,
        defaultValue: 'pending',
      },
      priority: {
        type: DataTypes.ENUM('low', 'medium', 'high', 'urgent'),
        allowNull: false,
        defaultValue: 'medium',
      },
      is_blocking: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: true,
      },
      response_due_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
      fulfilled_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
    },
    {
      tableName: 'task_requirements',
      underscored: true,
      timestamps: true,
    }
  );
}
