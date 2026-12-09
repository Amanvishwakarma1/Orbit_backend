import { DataTypes } from '#sequelize';

export function initOrgMessageModel(sequelize) {
  return sequelize.define(
    'OrgMessage',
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
      channel_type: {
        type: DataTypes.STRING(24),
        allowNull: false,
      },
      sender_employee_id: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      recipient_employee_id: {
        type: DataTypes.UUID,
        allowNull: true,
      },
      department_id: {
        type: DataTypes.UUID,
        allowNull: true,
      },
      reply_to_message_id: {
        type: DataTypes.UUID,
        allowNull: true,
      },
      body: {
        type: DataTypes.TEXT,
        allowNull: false,
        defaultValue: '',
      },
      attachment_key: {
        type: DataTypes.STRING(500),
        allowNull: true,
      },
      attachment_name: {
        type: DataTypes.STRING(255),
        allowNull: true,
      },
      attachment_mime: {
        type: DataTypes.STRING(120),
        allowNull: true,
      },
      attachment_size: {
        type: DataTypes.BIGINT,
        allowNull: true,
      },
      read_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
      deleted_for_employee_ids: {
        type: DataTypes.JSONB,
        allowNull: false,
        defaultValue: [],
      },
    },
    {
      tableName: 'org_messages',
      underscored: true,
      timestamps: true,
      paranoid: true,
      deletedAt: 'deleted_at',
    }
  );
}
