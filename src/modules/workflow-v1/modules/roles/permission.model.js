import { DataTypes } from '#sequelize';

export function initPermissionModel(sequelize) {
  return sequelize.define(
    'Permission',
    {
      id: {
        type: DataTypes.UUID,
        primaryKey: true,
        defaultValue: DataTypes.UUIDV4,
      },
      code: {
        type: DataTypes.STRING(100),
        allowNull: false,
        unique: true,
      },
      resource: {
        type: DataTypes.STRING(60),
        allowNull: false,
      },
      action: {
        type: DataTypes.STRING(60),
        allowNull: false,
      },
      description: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
    },
    {
      tableName: 'permissions',
      underscored: true,
      timestamps: true,
      updatedAt: false,
    }
  );
}
