import { DataTypes } from '#sequelize';

export function initRequirementResponseModel(sequelize) {
  return sequelize.define(
    'RequirementResponse',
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
      response_type: {
        type: DataTypes.ENUM(
          'accept',
          'reject',
          'clarification_request',
          'clarification_reply',
          'fulfill',
          'comment'
        ),
        allowNull: false,
      },
      message: {
        type: DataTypes.TEXT,
        allowNull: false,
      },
    },
    {
      tableName: 'requirement_responses',
      underscored: true,
      timestamps: true,
      updatedAt: false,
    }
  );
}
