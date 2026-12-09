import { z } from 'zod';
import { EMPLOYMENT_STATUSES, EMPLOYMENT_TYPES } from './employees.constants.js';

export const employeeIdParamsSchema = {
  params: z.object({
    employeeId: z.string().uuid(),
  }),
};

export const listEmployeesSchema = {
  query: z.object({
    page: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().positive().max(100).optional(),
    departmentId: z.string().uuid().optional(),
    managerId: z.string().uuid().optional(),
    employmentStatus: z.enum(EMPLOYMENT_STATUSES).optional(),
    employmentType: z.enum(EMPLOYMENT_TYPES).optional(),
    search: z.string().trim().max(120).optional(),
  }),
};

export const createEmployeeSchema = {
  body: z.object({
    userId: z.string().uuid(),
    employeeCode: z.string().trim().min(2).max(64).optional(),
    departmentId: z.string().uuid().optional().nullable(),
    managerId: z.string().uuid().optional().nullable(),
    designation: z.string().trim().max(120).optional().nullable(),
    employmentType: z.enum(EMPLOYMENT_TYPES).optional(),
    joiningDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format').optional().nullable(),
    employmentStatus: z.enum(EMPLOYMENT_STATUSES).optional(),
    roleIds: z.array(z.string().uuid()).min(1).optional(),
  }),
};

export const updateEmployeeSchema = {
  params: z.object({
    employeeId: z.string().uuid(),
  }),
  body: z
    .object({
      employeeCode: z.string().trim().min(2).max(64).optional(),
      departmentId: z.string().uuid().optional().nullable(),
      managerId: z.string().uuid().optional().nullable(),
      designation: z.string().trim().max(120).optional().nullable(),
      employmentType: z.enum(EMPLOYMENT_TYPES).optional(),
      joiningDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format').optional().nullable(),
      employmentStatus: z.enum(EMPLOYMENT_STATUSES).optional(),
    })
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one field must be provided for update',
    }),
};

export const assignDepartmentSchema = {
  params: z.object({
    employeeId: z.string().uuid(),
  }),
  body: z.object({
    departmentId: z.string().uuid().nullable(),
  }),
};

export const assignManagerSchema = {
  params: z.object({
    employeeId: z.string().uuid(),
  }),
  body: z.object({
    managerId: z.string().uuid().nullable(),
  }),
};

export const assignEmployeeRolesSchema = {
  params: z.object({
    employeeId: z.string().uuid(),
  }),
  body: z.object({
    roleIds: z.array(z.string().uuid()).min(1),
  }),
};
