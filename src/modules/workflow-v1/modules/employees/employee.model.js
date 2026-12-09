import { DataTypes } from '#sequelize';

export function initEmployeeModel(sequelize) {
  return sequelize.define(
    'Employee',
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
      user_id: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      employee_code: {
        type: DataTypes.STRING(64),
        allowNull: false,
      },
      department_id: {
        type: DataTypes.UUID,
        allowNull: true,
      },
      manager_id: {
        type: DataTypes.UUID,
        allowNull: true,
      },
      designation: {
        type: DataTypes.STRING(120),
        allowNull: true,
      },
      employment_type: {
        type: DataTypes.ENUM('full_time', 'part_time', 'contract', 'intern'),
        allowNull: false,
        defaultValue: 'full_time',
      },
      joining_date: {
        type: DataTypes.DATEONLY,
        allowNull: true,
      },
      employment_status: {
        type: DataTypes.ENUM('active', 'on_leave', 'terminated', 'resigned'),
        allowNull: false,
        defaultValue: 'active',
      },
    },
    {
      tableName: 'employees',
      underscored: true,
      timestamps: true,
    }
  );
}
