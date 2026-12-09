import { DataTypes } from '#sequelize';

export function initOrganizationModel(sequelize) {
  return sequelize.define(
    'Organization',
    {
      id: {
        type: DataTypes.UUID,
        primaryKey: true,
        defaultValue: DataTypes.UUIDV4,
      },
      name: {
        type: DataTypes.STRING(150),
        allowNull: false,
      },
      slug: {
        type: DataTypes.STRING(120),
        allowNull: false,
        unique: true,
      },
      email: {
        type: DataTypes.STRING(255),
        allowNull: false,
      },
      phone: {
        type: DataTypes.STRING(40),
        allowNull: true,
      },
      logo_url: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
      address: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
      status: {
        type: DataTypes.ENUM('active', 'suspended', 'inactive'),
        allowNull: false,
        defaultValue: 'active',
      },
      subscription_plan: {
        type: DataTypes.ENUM('standard', 'pro', 'enterprise'),
        allowNull: false,
        defaultValue: 'standard',
      },
    },
    {
      tableName: 'organizations',
      underscored: true,
      timestamps: true,
    }
  );
}
