import { DataTypes } from '#sequelize';

export function initDepartmentModel(sequelize) {
  return sequelize.define(
    'Department',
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
      name: {
        type: DataTypes.STRING(120),
        allowNull: false,
      },
      description: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
      manager_employee_id: {
        type: DataTypes.UUID,
        allowNull: true,
      },
      parent_department_id: {
        type: DataTypes.UUID,
        allowNull: true,
      },
      status: {
        type: DataTypes.ENUM('active', 'inactive'),
        allowNull: false,
        defaultValue: 'active',
      },
    },
    {
      tableName: 'departments',
      underscored: true,
      timestamps: true,
    }
  );
}
