import { DataTypes } from '#sequelize';

export function initTaskCommentModel(sequelize) {
  return sequelize.define(
    'TaskComment',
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
      task_id: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      author_employee_id: {
        type: DataTypes.UUID,
        allowNull: false,
      },
      parent_comment_id: {
        type: DataTypes.UUID,
        allowNull: true,
      },
      body: {
        type: DataTypes.TEXT,
        allowNull: false,
      },
      mentions: {
        type: DataTypes.JSONB,
        allowNull: false,
        defaultValue: [],
      },
      deleted_for_employee_ids: {
        type: DataTypes.JSONB,
        allowNull: false,
        defaultValue: [],
      },
      seen_by_employee_ids: {
        type: DataTypes.JSONB,
        allowNull: false,
        defaultValue: [],
      },
      edited_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
    },
    {
      tableName: 'task_comments',
      underscored: true,
      timestamps: true,
      paranoid: true,
      deletedAt: 'deleted_at',
    }
  );
}
