import { DataTypes } from '#sequelize';

export function initRequirementAttachmentModel(sequelize) {
  return sequelize.define(
    'RequirementAttachment',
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
      uploaded_by: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      storage_key: {
        type: DataTypes.TEXT,
        allowNull: false,
      },
      filename: {
        type: DataTypes.STRING(255),
        allowNull: false,
      },
      mime_type: {
        type: DataTypes.STRING(150),
        allowNull: false,
      },
      file_size: {
        type: DataTypes.BIGINT,
        allowNull: false,
        defaultValue: 0,
      },
      sha256_hash: {
        type: DataTypes.STRING(64),
        allowNull: false,
      },
      scan_status: {
        type: DataTypes.ENUM('pending', 'clean', 'infected', 'failed'),
        allowNull: false,
        defaultValue: 'clean',
      },
    },
    {
      tableName: 'requirement_attachments',
      underscored: true,
      timestamps: true,
      updatedAt: false,
    }
  );
}
