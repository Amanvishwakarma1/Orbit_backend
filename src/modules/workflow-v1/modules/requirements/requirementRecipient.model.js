import { DataTypes } from '#sequelize';

export function initRequirementRecipientModel(sequelize) {
  return sequelize.define(
    'RequirementRecipient',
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
      requirement_id: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      recipient_employee_id: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      is_primary: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      status: {
        type: DataTypes.ENUM(
          'pending',
          'accepted',
          'clarification_requested',
          'rejected',
          'fulfilled',
          'cancelled'
        ),
        allowNull: false,
        defaultValue: 'pending',
      },
      responded_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
      seen_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
    },
    {
      tableName: 'requirement_recipients',
      underscored: true,
      timestamps: true,
    }
  );
}
