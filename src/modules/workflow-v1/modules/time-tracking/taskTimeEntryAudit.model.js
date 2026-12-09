import { DataTypes } from '#sequelize';

export function initTaskTimeEntryAuditModel(sequelize) {
  return sequelize.define(
    'TaskTimeEntryAudit',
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
      time_entry_id: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      changed_by: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      previous_started_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
      new_started_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
      previous_ended_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
      new_ended_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
      previous_duration_minutes: {
        type: DataTypes.INTEGER,
        allowNull: true,
      },
      new_duration_minutes: {
        type: DataTypes.INTEGER,
        allowNull: false,
      },
      reason: {
        type: DataTypes.TEXT,
        allowNull: false,
      },
    },
    {
      tableName: 'task_time_entry_audits',
      underscored: true,
      timestamps: true,
      updatedAt: false,
    }
  );
}
