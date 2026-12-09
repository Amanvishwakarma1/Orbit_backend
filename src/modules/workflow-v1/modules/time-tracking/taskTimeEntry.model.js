import { DataTypes } from '#sequelize';

export function initTaskTimeEntryModel(sequelize) {
  return sequelize.define(
    'TaskTimeEntry',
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
      employee_id: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      entry_type: {
        type: DataTypes.ENUM('timer', 'manual'),
        allowNull: false,
      },
      started_at: {
        type: DataTypes.DATE,
        allowNull: false,
      },
      ended_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
      duration_minutes: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
      },
      notes: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
      is_billable: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: true,
      },
      status: {
        type: DataTypes.ENUM('running', 'stopped', 'corrected'),
        allowNull: false,
        defaultValue: 'running',
      },
    },
    {
      tableName: 'task_time_entries',
      underscored: true,
      timestamps: true,
    }
  );
}
