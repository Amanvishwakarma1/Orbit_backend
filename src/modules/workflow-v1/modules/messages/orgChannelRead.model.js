import { DataTypes } from '#sequelize';

export function initOrgChannelReadModel(sequelize) {
  return sequelize.define(
    'OrgChannelRead',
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
      employee_id: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      channel_key: {
        type: DataTypes.STRING(100),
        allowNull: false,
      },
      last_read_at: {
        type: DataTypes.DATE,
        allowNull: false,
      },
    },
    {
      tableName: 'org_channel_reads',
      underscored: true,
      timestamps: true,
    }
  );
}
