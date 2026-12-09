import { DataTypes } from '#sequelize';

export function initRolePermissionModel(sequelize) {
  return sequelize.define(
    'RolePermission',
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
      role_id: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      permission_id: {
        type: DataTypes.UUID,
        allowNull: false,
      },
    },
    {
      tableName: 'role_permissions',
      underscored: true,
      timestamps: true,
      updatedAt: false,
    }
  );
}
