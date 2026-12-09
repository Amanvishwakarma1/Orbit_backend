import { sequelize } from '../../config/database.js';
import { initAuditLogModel } from '../../modules/auth/auditLog.model.js';
import { initEmailVerificationTokenModel } from '../../modules/auth/emailVerificationToken.model.js';
import { initPasswordResetTokenModel } from '../../modules/auth/passwordResetToken.model.js';
import { initUserModel } from '../../modules/auth/user.model.js';
import { initUserSessionModel } from '../../modules/auth/userSession.model.js';
import { initTaskApprovalModel } from '../../modules/approvals/taskApproval.model.js';
import { initDepartmentModel } from '../../modules/departments/department.model.js';
import { initEmployeeModel } from '../../modules/employees/employee.model.js';
import { initOrganizationInvitationModel } from '../../modules/memberships/organizationInvitation.model.js';
import { initOrganizationMemberModel } from '../../modules/memberships/organizationMember.model.js';
import { initTaskMilestoneModel } from '../../modules/milestones/taskMilestone.model.js';
import { initOrganizationModel } from '../../modules/organizations/organization.model.js';
import { initOrganizationSettingsModel } from '../../modules/organizations/organizationSettings.model.js';
import { initRequirementAttachmentModel } from '../../modules/requirements/requirementAttachment.model.js';
import { initRequirementRecipientModel } from '../../modules/requirements/requirementRecipient.model.js';
import { initRequirementResponseModel } from '../../modules/requirements/requirementResponse.model.js';
import { initTaskRequirementModel } from '../../modules/requirements/taskRequirement.model.js';
import { initComparisonArtifactModel } from '../../modules/comparisons/comparisonArtifact.model.js';
import { initFileComparisonModel } from '../../modules/comparisons/fileComparison.model.js';
import { initTaskActivityModel } from '../../modules/comments/taskActivity.model.js';
import { initTaskCommentModel } from '../../modules/comments/taskComment.model.js';
import { initOrgChannelReadModel } from '../../modules/messages/orgChannelRead.model.js';
import { initOrgMessageModel } from '../../modules/messages/orgMessage.model.js';
import { initNotificationModel } from '../../modules/notifications/notification.model.js';
import { initNotificationPreferenceModel } from '../../modules/notifications/notificationPreference.model.js';
import { initEmployeeRoleModel } from '../../modules/roles/employeeRole.model.js';
import { initFileVersionModel } from '../../modules/files/fileVersion.model.js';
import { initTaskFileModel } from '../../modules/files/taskFile.model.js';
import { initPermissionModel } from '../../modules/roles/permission.model.js';
import { initRoleModel } from '../../modules/roles/role.model.js';
import { initRolePermissionModel } from '../../modules/roles/rolePermission.model.js';
import { initTaskModel } from '../../modules/tasks/task.model.js';
import { initTaskAssignmentHistoryModel } from '../../modules/tasks/taskAssignmentHistory.model.js';
import { initTaskTimeEntryModel } from '../../modules/time-tracking/taskTimeEntry.model.js';
import { initTaskTimeEntryAuditModel } from '../../modules/time-tracking/taskTimeEntryAudit.model.js';
import { initTaskWaitingPeriodModel } from '../../modules/time-tracking/taskWaitingPeriod.model.js';

const Organization = initOrganizationModel(sequelize);
const OrganizationSettings = initOrganizationSettingsModel(sequelize);
const User = initUserModel(sequelize);
const OrganizationMember = initOrganizationMemberModel(sequelize);
const OrganizationInvitation = initOrganizationInvitationModel(sequelize);
const UserSession = initUserSessionModel(sequelize);
const EmailVerificationToken = initEmailVerificationTokenModel(sequelize);
const PasswordResetToken = initPasswordResetTokenModel(sequelize);
const AuditLog = initAuditLogModel(sequelize);

const Department = initDepartmentModel(sequelize);
const Employee = initEmployeeModel(sequelize);
const Permission = initPermissionModel(sequelize);
const Role = initRoleModel(sequelize);
const RolePermission = initRolePermissionModel(sequelize);
const EmployeeRole = initEmployeeRoleModel(sequelize);
const Task = initTaskModel(sequelize);
const TaskMilestone = initTaskMilestoneModel(sequelize);
const TaskAssignmentHistory = initTaskAssignmentHistoryModel(sequelize);
const TaskApproval = initTaskApprovalModel(sequelize);
const TaskRequirement = initTaskRequirementModel(sequelize);
const RequirementRecipient = initRequirementRecipientModel(sequelize);
const RequirementResponse = initRequirementResponseModel(sequelize);
const RequirementAttachment = initRequirementAttachmentModel(sequelize);
const TaskWaitingPeriod = initTaskWaitingPeriodModel(sequelize);
const TaskFile = initTaskFileModel(sequelize);
const FileVersion = initFileVersionModel(sequelize);
const FileComparison = initFileComparisonModel(sequelize);
const ComparisonArtifact = initComparisonArtifactModel(sequelize);
const TaskTimeEntry = initTaskTimeEntryModel(sequelize);
const TaskTimeEntryAudit = initTaskTimeEntryAuditModel(sequelize);
const TaskComment = initTaskCommentModel(sequelize);
const TaskActivity = initTaskActivityModel(sequelize);
const Notification = initNotificationModel(sequelize);
const NotificationPreference = initNotificationPreferenceModel(sequelize);
const OrgMessage = initOrgMessageModel(sequelize);
const OrgChannelRead = initOrgChannelReadModel(sequelize);

// Phase 1 Associations
Organization.hasOne(OrganizationSettings, {
  foreignKey: 'organization_id',
  as: 'settings',
  onDelete: 'CASCADE',
});
OrganizationSettings.belongsTo(Organization, {
  foreignKey: 'organization_id',
  as: 'organization',
});

Organization.hasMany(OrganizationMember, {
  foreignKey: 'organization_id',
  as: 'members',
});
OrganizationMember.belongsTo(Organization, {
  foreignKey: 'organization_id',
  as: 'organization',
});

User.hasMany(OrganizationMember, {
  foreignKey: 'user_id',
  as: 'memberships',
});
OrganizationMember.belongsTo(User, {
  foreignKey: 'user_id',
  as: 'user',
});

Organization.hasMany(OrganizationInvitation, {
  foreignKey: 'organization_id',
  as: 'invitations',
});
OrganizationInvitation.belongsTo(Organization, {
  foreignKey: 'organization_id',
  as: 'organization',
});
OrganizationInvitation.belongsTo(User, {
  foreignKey: 'invited_by_user_id',
  as: 'invitedBy',
});
OrganizationInvitation.belongsTo(User, {
  foreignKey: 'accepted_by_user_id',
  as: 'acceptedBy',
});
OrganizationInvitation.belongsTo(Department, {
  foreignKey: 'department_id',
  as: 'department',
});
OrganizationInvitation.belongsTo(Employee, {
  foreignKey: 'manager_id',
  as: 'manager',
});

User.hasMany(UserSession, {
  foreignKey: 'user_id',
  as: 'sessions',
});
UserSession.belongsTo(User, {
  foreignKey: 'user_id',
  as: 'user',
});
UserSession.belongsTo(Organization, {
  foreignKey: 'organization_id',
  as: 'organization',
});

User.hasMany(EmailVerificationToken, {
  foreignKey: 'user_id',
  as: 'emailVerificationTokens',
});
EmailVerificationToken.belongsTo(User, {
  foreignKey: 'user_id',
  as: 'user',
});

User.hasMany(PasswordResetToken, {
  foreignKey: 'user_id',
  as: 'passwordResetTokens',
});
PasswordResetToken.belongsTo(User, {
  foreignKey: 'user_id',
  as: 'user',
});

AuditLog.belongsTo(Organization, {
  foreignKey: 'organization_id',
  as: 'organization',
});
AuditLog.belongsTo(User, {
  foreignKey: 'actor_user_id',
  as: 'actor',
});

// Phase 2 Associations
Organization.hasMany(Department, {
  foreignKey: 'organization_id',
  as: 'departments',
});
Department.belongsTo(Organization, {
  foreignKey: 'organization_id',
  as: 'organization',
});
Department.belongsTo(Department, {
  foreignKey: 'parent_department_id',
  as: 'parentDepartment',
});
Department.hasMany(Department, {
  foreignKey: 'parent_department_id',
  as: 'childDepartments',
});
Department.belongsTo(Employee, {
  foreignKey: 'manager_employee_id',
  as: 'managerEmployee',
});

Organization.hasMany(Employee, {
  foreignKey: 'organization_id',
  as: 'employees',
});
Employee.belongsTo(Organization, {
  foreignKey: 'organization_id',
  as: 'organization',
});
Employee.belongsTo(User, {
  foreignKey: 'user_id',
  as: 'user',
});
User.hasMany(Employee, {
  foreignKey: 'user_id',
  as: 'employeeProfiles',
});
Employee.belongsTo(Department, {
  foreignKey: 'department_id',
  as: 'department',
});
Department.hasMany(Employee, {
  foreignKey: 'department_id',
  as: 'employees',
});
Employee.belongsTo(Employee, {
  foreignKey: 'manager_id',
  as: 'manager',
});
Employee.hasMany(Employee, {
  foreignKey: 'manager_id',
  as: 'directReports',
});

Organization.hasMany(Role, {
  foreignKey: 'organization_id',
  as: 'roles',
});
Role.belongsTo(Organization, {
  foreignKey: 'organization_id',
  as: 'organization',
});

Role.belongsToMany(Permission, {
  through: RolePermission,
  foreignKey: 'role_id',
  otherKey: 'permission_id',
  as: 'permissions',
});
Permission.belongsToMany(Role, {
  through: RolePermission,
  foreignKey: 'permission_id',
  otherKey: 'role_id',
  as: 'roles',
});
Role.hasMany(RolePermission, {
  foreignKey: 'role_id',
  as: 'rolePermissions',
});
RolePermission.belongsTo(Role, {
  foreignKey: 'role_id',
  as: 'role',
});
RolePermission.belongsTo(Permission, {
  foreignKey: 'permission_id',
  as: 'permission',
});

Employee.belongsToMany(Role, {
  through: EmployeeRole,
  foreignKey: 'employee_id',
  otherKey: 'role_id',
  as: 'roles',
});
Role.belongsToMany(Employee, {
  through: EmployeeRole,
  foreignKey: 'role_id',
  otherKey: 'employee_id',
  as: 'employees',
});
Employee.hasMany(EmployeeRole, {
  foreignKey: 'employee_id',
  as: 'employeeRoles',
});
EmployeeRole.belongsTo(Employee, {
  foreignKey: 'employee_id',
  as: 'employee',
});
EmployeeRole.belongsTo(Role, {
  foreignKey: 'role_id',
  as: 'role',
});

// Phase 3 Associations
Organization.hasMany(Task, { foreignKey: 'organization_id', as: 'tasks' });
Task.belongsTo(Organization, { foreignKey: 'organization_id', as: 'organization' });
Task.belongsTo(Employee, { foreignKey: 'created_by', as: 'creator' });
Task.belongsTo(Employee, { foreignKey: 'assigned_to', as: 'assignee' });
Task.belongsTo(Department, { foreignKey: 'department_id', as: 'department' });
Task.belongsTo(Task, { foreignKey: 'parent_task_id', as: 'parentTask' });
Task.hasMany(Task, { foreignKey: 'parent_task_id', as: 'subtasks' });

Task.hasMany(TaskMilestone, { foreignKey: 'task_id', as: 'milestones' });
TaskMilestone.belongsTo(Task, { foreignKey: 'task_id', as: 'task' });
TaskMilestone.belongsTo(Employee, { foreignKey: 'completed_by', as: 'completedBy' });

Task.hasMany(TaskAssignmentHistory, { foreignKey: 'task_id', as: 'assignmentHistory' });
TaskAssignmentHistory.belongsTo(Task, { foreignKey: 'task_id', as: 'task' });
TaskAssignmentHistory.belongsTo(Employee, { foreignKey: 'previous_employee_id', as: 'previousEmployee' });
TaskAssignmentHistory.belongsTo(Employee, { foreignKey: 'new_employee_id', as: 'newEmployee' });
TaskAssignmentHistory.belongsTo(Employee, { foreignKey: 'changed_by', as: 'changedBy' });

Task.hasMany(TaskApproval, { foreignKey: 'task_id', as: 'approvals' });
TaskApproval.belongsTo(Task, { foreignKey: 'task_id', as: 'task' });
TaskApproval.belongsTo(Employee, { foreignKey: 'reviewer_id', as: 'reviewer' });

// Phase 4 Associations
Task.hasMany(TaskRequirement, { foreignKey: 'task_id', as: 'requirements' });
TaskRequirement.belongsTo(Task, { foreignKey: 'task_id', as: 'task' });
TaskRequirement.belongsTo(Employee, { foreignKey: 'requested_by', as: 'requester' });
TaskRequirement.belongsTo(Department, { foreignKey: 'target_department_id', as: 'targetDepartment' });

TaskRequirement.hasMany(RequirementRecipient, { foreignKey: 'requirement_id', as: 'recipients' });
RequirementRecipient.belongsTo(TaskRequirement, { foreignKey: 'requirement_id', as: 'requirement' });
RequirementRecipient.belongsTo(Employee, { foreignKey: 'recipient_employee_id', as: 'recipient' });

TaskRequirement.hasMany(RequirementResponse, { foreignKey: 'requirement_id', as: 'responses' });
RequirementResponse.belongsTo(TaskRequirement, { foreignKey: 'requirement_id', as: 'requirement' });
RequirementResponse.belongsTo(Employee, { foreignKey: 'recipient_employee_id', as: 'responder' });

TaskRequirement.hasMany(RequirementAttachment, { foreignKey: 'requirement_id', as: 'attachments' });
RequirementAttachment.belongsTo(TaskRequirement, { foreignKey: 'requirement_id', as: 'requirement' });
RequirementAttachment.belongsTo(Employee, { foreignKey: 'uploaded_by', as: 'uploader' });

Task.hasMany(TaskWaitingPeriod, { foreignKey: 'task_id', as: 'waitingPeriods' });
TaskWaitingPeriod.belongsTo(Task, { foreignKey: 'task_id', as: 'task' });
TaskRequirement.hasMany(TaskWaitingPeriod, { foreignKey: 'requirement_id', as: 'waitingPeriods' });
TaskWaitingPeriod.belongsTo(TaskRequirement, { foreignKey: 'requirement_id', as: 'requirement' });

// Phase 5 Associations
Task.hasMany(TaskFile, { foreignKey: 'task_id', as: 'files' });
TaskFile.belongsTo(Task, { foreignKey: 'task_id', as: 'task' });
TaskFile.belongsTo(Employee, { foreignKey: 'created_by', as: 'creator' });
TaskFile.hasMany(FileVersion, { foreignKey: 'task_file_id', as: 'versions' });
TaskFile.belongsTo(FileVersion, { foreignKey: 'reference_version_id', as: 'referenceVersion' });
FileVersion.belongsTo(TaskFile, { foreignKey: 'task_file_id', as: 'taskFile' });
FileVersion.belongsTo(Employee, { foreignKey: 'uploaded_by', as: 'uploader' });

// Phase 6 Associations
Task.hasMany(FileComparison, { foreignKey: 'task_id', as: 'comparisons' });
FileComparison.belongsTo(Task, { foreignKey: 'task_id', as: 'task' });
TaskFile.hasMany(FileComparison, { foreignKey: 'task_file_id', as: 'comparisons' });
FileComparison.belongsTo(TaskFile, { foreignKey: 'task_file_id', as: 'taskFile' });
FileComparison.belongsTo(FileVersion, { foreignKey: 'source_version_id', as: 'sourceVersion' });
FileComparison.belongsTo(FileVersion, { foreignKey: 'target_version_id', as: 'targetVersion' });
FileComparison.belongsTo(Employee, { foreignKey: 'requested_by', as: 'requestedBy' });
FileComparison.hasMany(ComparisonArtifact, { foreignKey: 'comparison_id', as: 'artifacts' });
ComparisonArtifact.belongsTo(FileComparison, { foreignKey: 'comparison_id', as: 'comparison' });

// Phase 7 Associations
Task.hasMany(TaskTimeEntry, { foreignKey: 'task_id', as: 'timeEntries' });
TaskTimeEntry.belongsTo(Task, { foreignKey: 'task_id', as: 'task' });
TaskTimeEntry.belongsTo(Employee, { foreignKey: 'employee_id', as: 'employee' });
TaskTimeEntry.hasMany(TaskTimeEntryAudit, { foreignKey: 'time_entry_id', as: 'audits' });
TaskTimeEntryAudit.belongsTo(TaskTimeEntry, { foreignKey: 'time_entry_id', as: 'timeEntry' });
TaskTimeEntryAudit.belongsTo(Employee, { foreignKey: 'changed_by', as: 'changedBy' });

// Phase 8 Associations
Task.hasMany(TaskComment, { foreignKey: 'task_id', as: 'comments' });
TaskComment.belongsTo(Task, { foreignKey: 'task_id', as: 'task' });
TaskComment.belongsTo(Employee, { foreignKey: 'author_employee_id', as: 'author' });
TaskComment.belongsTo(TaskComment, { foreignKey: 'parent_comment_id', as: 'parentComment' });
TaskComment.hasMany(TaskComment, { foreignKey: 'parent_comment_id', as: 'replies' });

Task.hasMany(TaskActivity, { foreignKey: 'task_id', as: 'activities' });
TaskActivity.belongsTo(Task, { foreignKey: 'task_id', as: 'task' });
TaskActivity.belongsTo(Employee, { foreignKey: 'actor_employee_id', as: 'actor' });

Organization.hasMany(Notification, { foreignKey: 'organization_id', as: 'notifications' });
Notification.belongsTo(User, { foreignKey: 'recipient_user_id', as: 'recipientUser' });
Notification.belongsTo(Employee, { foreignKey: 'recipient_employee_id', as: 'recipientEmployee' });

Organization.hasMany(NotificationPreference, { foreignKey: 'organization_id', as: 'notificationPreferences' });
NotificationPreference.belongsTo(User, { foreignKey: 'user_id', as: 'user' });

// Organization Messaging Associations
Organization.hasMany(OrgMessage, { foreignKey: 'organization_id', as: 'messages' });
OrgMessage.belongsTo(Employee, { foreignKey: 'sender_employee_id', as: 'sender' });
OrgMessage.belongsTo(Employee, { foreignKey: 'recipient_employee_id', as: 'recipient' });
OrgMessage.belongsTo(Department, { foreignKey: 'department_id', as: 'department' });
OrgMessage.belongsTo(OrgMessage, { foreignKey: 'reply_to_message_id', as: 'replyTo' });

Organization.hasMany(OrgChannelRead, { foreignKey: 'organization_id', as: 'channelReads' });
OrgChannelRead.belongsTo(Employee, { foreignKey: 'employee_id', as: 'employee' });

export const models = {
  Organization,
  OrganizationSettings,
  User,
  OrganizationMember,
  OrganizationInvitation,
  UserSession,
  EmailVerificationToken,
  PasswordResetToken,
  AuditLog,
  Department,
  Employee,
  Permission,
  Role,
  RolePermission,
  EmployeeRole,
  Task,
  TaskMilestone,
  TaskAssignmentHistory,
  TaskApproval,
  TaskRequirement,
  RequirementRecipient,
  RequirementResponse,
  RequirementAttachment,
  TaskWaitingPeriod,
  TaskFile,
  FileVersion,
  FileComparison,
  ComparisonArtifact,
  TaskTimeEntry,
  TaskTimeEntryAudit,
  TaskComment,
  TaskActivity,
  Notification,
  NotificationPreference,
  OrgMessage,
  OrgChannelRead,
};

export {
  AuditLog,
  ComparisonArtifact,
  Department,
  EmailVerificationToken,
  Employee,
  EmployeeRole,
  FileComparison,
  FileVersion,
  Notification,
  NotificationPreference,
  OrgChannelRead,
  Organization,
  OrganizationInvitation,
  OrganizationMember,
  OrganizationSettings,
  OrgMessage,
  PasswordResetToken,
  Permission,
  RequirementAttachment,
  RequirementRecipient,
  RequirementResponse,
  Role,
  RolePermission,
  sequelize,
  Task,
  TaskActivity,
  TaskApproval,
  TaskAssignmentHistory,
  TaskComment,
  TaskFile,
  TaskMilestone,
  TaskRequirement,
  TaskTimeEntry,
  TaskTimeEntryAudit,
  TaskWaitingPeriod,
  User,
  UserSession,
};
