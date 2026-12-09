'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TABLE org_messages
      ADD COLUMN IF NOT EXISTS deleted_for_employee_ids JSONB NOT NULL DEFAULT '[]'::jsonb;

      ALTER TABLE task_comments
      ADD COLUMN IF NOT EXISTS deleted_for_employee_ids JSONB NOT NULL DEFAULT '[]'::jsonb;
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TABLE org_messages
      DROP COLUMN IF EXISTS deleted_for_employee_ids;

      ALTER TABLE task_comments
      DROP COLUMN IF EXISTS deleted_for_employee_ids;
    `);
  },
};
