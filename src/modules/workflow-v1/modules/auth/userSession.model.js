import { DataTypes } from '#sequelize';

export function initUserSessionModel(sequelize) {
  return sequelize.define(
    'UserSession',
    {
      id: {
        type: DataTypes.UUID,
        primaryKey: true,
        defaultValue: DataTypes.UUIDV4,
      },
      user_id: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      organization_id: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      refresh_token_hash: {
        type: DataTypes.STRING(64),
        allowNull: false,
        unique: true,
      },
      token_family_id: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      ip_address: {
        type: DataTypes.STRING(64),
        allowNull: true,
      },
      user_agent: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
      expires_at: {
        type: DataTypes.DATE,
        allowNull: false,
      },
      last_used_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
      revoked_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
      revoke_reason: {
        type: DataTypes.STRING(64),
        allowNull: true,
      },
    },
    {
      tableName: 'user_sessions',
      underscored: true,
      timestamps: true,
    }
  );
}
