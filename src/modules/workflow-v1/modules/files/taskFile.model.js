import { DataTypes } from '#sequelize';

export function initTaskFileModel(sequelize) {
  return sequelize.define(
    'TaskFile',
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
      title: {
        type: DataTypes.STRING(250),
        allowNull: false,
      },
      category: {
        type: DataTypes.ENUM(
          'manager_reference',
          'employee_working',
          'supporting',
          'final_submission'
        ),
        allowNull: false,
        defaultValue: 'employee_working',
      },
      reference_version_id: {
        type: DataTypes.UUID,
        allowNull: true,
      },
      created_by: {
        type: DataTypes.UUID,
        allowNull: false,
      },
    },
    {
      tableName: 'task_files',
      underscored: true,
      timestamps: true,
    }
  );
}
