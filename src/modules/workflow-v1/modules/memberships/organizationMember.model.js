import { DataTypes } from '#sequelize';

export function initOrganizationMemberModel(sequelize) {
  return sequelize.define(
    'OrganizationMember',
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
      role: {
        type: DataTypes.ENUM(
          'organization_owner',
          'organization_admin',
          'department_manager',
          'line_manager',
          'employee'
        ),
        allowNull: false,
        defaultValue: 'employee',
      },
      status: {
        type: DataTypes.ENUM('active', 'invited', 'suspended', 'removed'),
        allowNull: false,
        defaultValue: 'active',
      },
      joined_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
    },
    {
      tableName: 'organization_members',
      underscored: true,
      timestamps: true,
    }
  );
}
