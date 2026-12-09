import { DataTypes } from '#sequelize';

export function initEmployeeRoleModel(sequelize) {
  return sequelize.define(
    'EmployeeRole',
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
      employee_id: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      role_id: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      assigned_by: {
        type: DataTypes.UUID,
        allowNull: true,
      },
    },
    {
      tableName: 'employee_roles',
      underscored: true,
      timestamps: true,
      updatedAt: false,
    }
  );
}
