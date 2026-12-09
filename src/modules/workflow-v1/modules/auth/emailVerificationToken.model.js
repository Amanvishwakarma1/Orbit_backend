import { DataTypes } from '#sequelize';

export function initEmailVerificationTokenModel(sequelize) {
  return sequelize.define(
    'EmailVerificationToken',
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
      token_hash: {
        type: DataTypes.STRING(64),
        allowNull: false,
        unique: true,
      },
      expires_at: {
        type: DataTypes.DATE,
        allowNull: false,
      },
      verified_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
    },
    {
      tableName: 'email_verification_tokens',
      underscored: true,
      timestamps: true,
      updatedAt: false,
    }
  );
}
