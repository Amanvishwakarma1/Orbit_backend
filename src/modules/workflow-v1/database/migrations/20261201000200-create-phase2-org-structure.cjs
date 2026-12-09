'use strict';

const PERMISSIONS_SEED = [
  ['organization:read', 'organization', 'read', 'View organization profile'],
  ['organization:manage', 'organization', 'manage', 'Manage organization profile and settings'],
  ['membership:read', 'membership', 'read', 'View organization members'],
  ['membership:manage', 'membership', 'manage', 'Invite and manage organization memberships'],
  ['department:read', 'department', 'read', 'View departments and department hierarchy'],
  ['department:manage', 'department', 'manage', 'Create, update, and deactivate departments'],
  ['employee:read', 'employee', 'read', 'View employee directory and reporting lines'],
  ['employee:manage', 'employee', 'manage', 'Manage employee records, departments, and managers'],
  ['role:read', 'role', 'read', 'View roles and permission assignments'],
  ['role:manage', 'role', 'manage', 'Create/edit roles and assign employee roles'],
  ['task:create', 'task', 'create', 'Create and assign tasks'],
  ['task:read_all', 'task', 'read_all', 'View all organization or managed tasks'],
  ['task:read_assigned', 'task', 'read_assigned', 'View assigned and shared tasks'],
  ['task:manage', 'task', 'manage', 'Update, reassign, and manage tasks'],
  ['task:execute', 'task', 'execute', 'Accept, work on, and submit assigned tasks'],
  ['task:approve', 'task', 'approve', 'Review, request revisions, and approve tasks'],
  ['requirement:create', 'requirement', 'create', 'Raise task requirements and dependencies'],
  ['requirement:respond', 'requirement', 'respond', 'Respond to and fulfill assigned requirements'],
  ['requirement:read', 'requirement', 'read', 'Monitor task requirements and dependencies'],
  ['file:upload', 'file', 'upload', 'Upload task documents and file versions'],
  ['file:designate_reference', 'file', 'designate_reference', 'Designate original reference file versions'],
  ['file:download', 'file', 'download', 'Download authorized task documents'],
  ['comparison:run', 'comparison', 'run', 'Request document comparisons'],
  ['comparison:read', 'comparison', 'read', 'View document comparison diffs and reports'],
  ['time:track', 'time', 'track', 'Start/stop work timers and log time entries'],
  ['time:correct', 'time', 'correct', 'Correct and audit time entries'],
  ['report:manager', 'report', 'manager', 'Access manager analytics and workload dashboards'],
  ['report:employee', 'report', 'employee', 'Access personal employee productivity dashboard'],
  ['audit:read', 'audit', 'read', 'Inspect organization audit logs'],
];

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    // 1. departments
    await queryInterface.createTable('departments', {
      id: {
        type: Sequelize.UUID,
        primaryKey: true,
        allowNull: false,
        defaultValue: Sequelize.literal('gen_random_uuid()'),
      },
      organization_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'organizations', key: 'id' },
        onDelete: 'CASCADE',
      },
      name: {
        type: Sequelize.STRING(120),
        allowNull: false,
      },
      description: {
        type: Sequelize.TEXT,
        allowNull: true,
      },
      manager_employee_id: {
        type: Sequelize.UUID,
        allowNull: true,
      },
      parent_department_id: {
        type: Sequelize.UUID,
        allowNull: true,
      },
      status: {
        type: Sequelize.ENUM('active', 'inactive'),
        allowNull: false,
        defaultValue: 'active',
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
      updated_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    });

    await queryInterface.addConstraint('departments', {
      fields: ['organization_id', 'id'],
      type: 'unique',
      name: 'departments_org_id_uq',
    });
    await queryInterface.sequelize.query(
      'CREATE UNIQUE INDEX departments_org_name_lower_uq ON departments (organization_id, LOWER(name));'
    );
    await queryInterface.addConstraint('departments', {
      fields: ['organization_id', 'parent_department_id'],
      type: 'foreign key',
      name: 'departments_parent_org_fk',
      references: { table: 'departments', fields: ['organization_id', 'id'] },
      onDelete: 'SET NULL',
    });

    // 2. employees
    await queryInterface.createTable('employees', {
      id: {
        type: Sequelize.UUID,
        primaryKey: true,
        allowNull: false,
        defaultValue: Sequelize.literal('gen_random_uuid()'),
      },
      organization_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'organizations', key: 'id' },
        onDelete: 'CASCADE',
      },
      user_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      employee_code: {
        type: Sequelize.STRING(64),
        allowNull: false,
      },
      department_id: {
        type: Sequelize.UUID,
        allowNull: true,
      },
      manager_id: {
        type: Sequelize.UUID,
        allowNull: true,
      },
      designation: {
        type: Sequelize.STRING(120),
        allowNull: true,
      },
      employment_type: {
        type: Sequelize.ENUM('full_time', 'part_time', 'contract', 'intern'),
        allowNull: false,
        defaultValue: 'full_time',
      },
      joining_date: {
        type: Sequelize.DATEONLY,
        allowNull: true,
      },
      employment_status: {
        type: Sequelize.ENUM('active', 'on_leave', 'terminated', 'resigned'),
        allowNull: false,
        defaultValue: 'active',
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
      updated_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    });

    await queryInterface.addConstraint('employees', {
      fields: ['organization_id', 'id'],
      type: 'unique',
      name: 'employees_org_id_uq',
    });
    await queryInterface.addConstraint('employees', {
      fields: ['organization_id', 'user_id'],
      type: 'unique',
      name: 'employees_org_user_uq',
    });
    await queryInterface.addConstraint('employees', {
      fields: ['organization_id', 'employee_code'],
      type: 'unique',
      name: 'employees_org_code_uq',
    });
    await queryInterface.addConstraint('employees', {
      fields: ['organization_id', 'user_id'],
      type: 'foreign key',
      name: 'employees_org_member_fk',
      references: { table: 'organization_members', fields: ['organization_id', 'user_id'] },
      onDelete: 'CASCADE',
    });
    await queryInterface.addConstraint('employees', {
      fields: ['organization_id', 'department_id'],
      type: 'foreign key',
      name: 'employees_department_org_fk',
      references: { table: 'departments', fields: ['organization_id', 'id'] },
      onDelete: 'SET NULL',
    });
    await queryInterface.addConstraint('employees', {
      fields: ['organization_id', 'manager_id'],
      type: 'foreign key',
      name: 'employees_manager_org_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'SET NULL',
    });

    // Complete circular department -> manager_employee composite FK
    await queryInterface.addConstraint('departments', {
      fields: ['organization_id', 'manager_employee_id'],
      type: 'foreign key',
      name: 'departments_manager_employee_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'SET NULL',
    });

    // 3. permissions (global catalog)
    await queryInterface.createTable('permissions', {
      id: {
        type: Sequelize.UUID,
        primaryKey: true,
        allowNull: false,
        defaultValue: Sequelize.literal('gen_random_uuid()'),
      },
      code: {
        type: Sequelize.STRING(100),
        allowNull: false,
        unique: true,
      },
      resource: {
        type: Sequelize.STRING(60),
        allowNull: false,
      },
      action: {
        type: Sequelize.STRING(60),
        allowNull: false,
      },
      description: {
        type: Sequelize.TEXT,
        allowNull: true,
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    });

    for (const [code, resource, action, description] of PERMISSIONS_SEED) {
      await queryInterface.sequelize.query(
        `INSERT INTO permissions (code, resource, action, description)
         VALUES (:code, :resource, :action, :description)
         ON CONFLICT (code) DO NOTHING;`,
        { replacements: { code, resource, action, description } }
      );
    }

    // 4. roles
    await queryInterface.createTable('roles', {
      id: {
        type: Sequelize.UUID,
        primaryKey: true,
        allowNull: false,
        defaultValue: Sequelize.literal('gen_random_uuid()'),
      },
      organization_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'organizations', key: 'id' },
        onDelete: 'CASCADE',
      },
      name: {
        type: Sequelize.STRING(100),
        allowNull: false,
      },
      slug: {
        type: Sequelize.STRING(100),
        allowNull: false,
      },
      description: {
        type: Sequelize.TEXT,
        allowNull: true,
      },
      is_system_default: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
      updated_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    });

    await queryInterface.addConstraint('roles', {
      fields: ['organization_id', 'id'],
      type: 'unique',
      name: 'roles_org_id_uq',
    });
    await queryInterface.addConstraint('roles', {
      fields: ['organization_id', 'slug'],
      type: 'unique',
      name: 'roles_org_slug_uq',
    });

    // 5. role_permissions
    await queryInterface.createTable('role_permissions', {
      id: {
        type: Sequelize.UUID,
        primaryKey: true,
        allowNull: false,
        defaultValue: Sequelize.literal('gen_random_uuid()'),
      },
      organization_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      role_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      permission_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'permissions', key: 'id' },
        onDelete: 'CASCADE',
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    });

    await queryInterface.addConstraint('role_permissions', {
      fields: ['organization_id', 'role_id'],
      type: 'foreign key',
      name: 'role_permissions_role_org_fk',
      references: { table: 'roles', fields: ['organization_id', 'id'] },
      onDelete: 'CASCADE',
    });
    await queryInterface.addConstraint('role_permissions', {
      fields: ['role_id', 'permission_id'],
      type: 'unique',
      name: 'role_permissions_role_perm_uq',
    });

    // 6. employee_roles
    await queryInterface.createTable('employee_roles', {
      id: {
        type: Sequelize.UUID,
        primaryKey: true,
        allowNull: false,
        defaultValue: Sequelize.literal('gen_random_uuid()'),
      },
      organization_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      employee_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      role_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      assigned_by: {
        type: Sequelize.UUID,
        allowNull: true,
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    });

    await queryInterface.addConstraint('employee_roles', {
      fields: ['organization_id', 'employee_id'],
      type: 'foreign key',
      name: 'employee_roles_employee_org_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'CASCADE',
    });
    await queryInterface.addConstraint('employee_roles', {
      fields: ['organization_id', 'role_id'],
      type: 'foreign key',
      name: 'employee_roles_role_org_fk',
      references: { table: 'roles', fields: ['organization_id', 'id'] },
      onDelete: 'CASCADE',
    });
    await queryInterface.addConstraint('employee_roles', {
      fields: ['organization_id', 'assigned_by'],
      type: 'foreign key',
      name: 'employee_roles_assigned_by_org_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'SET NULL',
    });
    await queryInterface.addConstraint('employee_roles', {
      fields: ['employee_id', 'role_id'],
      type: 'unique',
      name: 'employee_roles_emp_role_uq',
    });

    // 7. Extend organization_invitations with department_id and manager_id
    await queryInterface.addColumn('organization_invitations', 'department_id', {
      type: Sequelize.UUID,
      allowNull: true,
    });
    await queryInterface.addColumn('organization_invitations', 'manager_id', {
      type: Sequelize.UUID,
      allowNull: true,
    });
    await queryInterface.addConstraint('organization_invitations', {
      fields: ['organization_id', 'department_id'],
      type: 'foreign key',
      name: 'organization_invitations_department_org_fk',
      references: { table: 'departments', fields: ['organization_id', 'id'] },
      onDelete: 'SET NULL',
    });
    await queryInterface.addConstraint('organization_invitations', {
      fields: ['organization_id', 'manager_id'],
      type: 'foreign key',
      name: 'organization_invitations_manager_org_fk',
      references: { table: 'employees', fields: ['organization_id', 'id'] },
      onDelete: 'SET NULL',
    });

    // 8. Enable Row-Level Security on Phase 2 tenant tables
    await queryInterface.sequelize.query(`
      ALTER TABLE departments ENABLE ROW LEVEL SECURITY;
      ALTER TABLE employees ENABLE ROW LEVEL SECURITY;
      ALTER TABLE roles ENABLE ROW LEVEL SECURITY;
      ALTER TABLE role_permissions ENABLE ROW LEVEL SECURITY;
      ALTER TABLE employee_roles ENABLE ROW LEVEL SECURITY;

      CREATE POLICY departments_tenant_isolation ON departments
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      CREATE POLICY employees_tenant_isolation ON employees
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      CREATE POLICY roles_tenant_isolation ON roles
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      CREATE POLICY role_permissions_tenant_isolation ON role_permissions
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      CREATE POLICY employee_roles_tenant_isolation ON employee_roles
        USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
        WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO wm_app_user;
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO wm_app_user;
    `);
  },

  async down(queryInterface) {
    await queryInterface.removeConstraint('organization_invitations', 'organization_invitations_manager_org_fk');
    await queryInterface.removeConstraint('organization_invitations', 'organization_invitations_department_org_fk');
    await queryInterface.removeColumn('organization_invitations', 'manager_id');
    await queryInterface.removeColumn('organization_invitations', 'department_id');

    await queryInterface.removeConstraint('departments', 'departments_manager_employee_fk');

    await queryInterface.dropTable('employee_roles');
    await queryInterface.dropTable('role_permissions');
    await queryInterface.dropTable('roles');
    await queryInterface.dropTable('permissions');
    await queryInterface.dropTable('employees');
    await queryInterface.dropTable('departments');

    await queryInterface.sequelize.query(`
      DROP TYPE IF EXISTS enum_departments_status;
      DROP TYPE IF EXISTS enum_employees_employment_type;
      DROP TYPE IF EXISTS enum_employees_employment_status;
    `);
  },
};
