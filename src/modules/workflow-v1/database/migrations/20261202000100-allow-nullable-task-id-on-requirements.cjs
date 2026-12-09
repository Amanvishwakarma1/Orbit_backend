'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.changeColumn('task_requirements', 'task_id', {
      type: Sequelize.UUID,
      allowNull: true,
    });
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.sequelize.query('DELETE FROM task_requirements WHERE task_id IS NULL;');
    await queryInterface.changeColumn('task_requirements', 'task_id', {
      type: Sequelize.UUID,
      allowNull: false,
    });
  },
};
