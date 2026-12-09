import { DataTypes } from '#sequelize';

export function initOrganizationInvitationModel(sequelize) {
  return sequelize.define(
    'OrganizationInvitation',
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
      email: {
        type: DataTypes.STRING(255),
        allowNull: false,
      },
      invited_by_user_id: {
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
      designation: {
        type: DataTypes.STRING(120),
        allowNull: true,
      },
      department_id: {
        type: DataTypes.UUID,
        allowNull: true,
      },
      manager_id: {
        type: DataTypes.UUID,
        allowNull: true,
      },
      token_hash: {
        type: DataTypes.STRING(64),
        allowNull: false,
        unique: true,
      },
      status: {
        type: DataTypes.ENUM('pending', 'accepted', 'revoked', 'expired'),
        allowNull: false,
        defaultValue: 'pending',
      },
      expires_at: {
        type: DataTypes.DATE,
        allowNull: false,
      },
      accepted_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
      accepted_by_user_id: {
        type: DataTypes.UUID,
        allowNull: true,
      },
    },
    {
      tableName: 'organization_invitations',
      underscored: true,
      timestamps: true,
    }
  );
}
