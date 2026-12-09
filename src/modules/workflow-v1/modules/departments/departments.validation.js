import { z } from 'zod';
import { DEPARTMENT_STATUSES } from './departments.constants.js';

export const listDepartmentsSchema = {
  query: z.object({
    status: z.enum(DEPARTMENT_STATUSES).optional(),
    search: z.string().trim().max(120).optional(),
    tree: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => v === 'true'),
  }),
};

export const departmentIdParamsSchema = {
  params: z.object({
    departmentId: z.string().uuid(),
  }),
};

export const createDepartmentSchema = {
  body: z.object({
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(1000).optional().nullable(),
    parentDepartmentId: z.string().uuid().optional().nullable(),
    managerEmployeeId: z.string().uuid().optional().nullable(),
    status: z.enum(DEPARTMENT_STATUSES).optional(),
  }),
};

export const updateDepartmentSchema = {
  params: z.object({
    departmentId: z.string().uuid(),
  }),
  body: z
    .object({
      name: z.string().trim().min(2).max(120).optional(),
      description: z.string().trim().max(1000).optional().nullable(),
      parentDepartmentId: z.string().uuid().optional().nullable(),
      managerEmployeeId: z.string().uuid().optional().nullable(),
      status: z.enum(DEPARTMENT_STATUSES).optional(),
    })
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one field must be provided for update',
    }),
};

export const deleteDepartmentSchema = {
  params: z.object({
    departmentId: z.string().uuid(),
  }),
  query: z.object({
    hard: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => v === 'true'),
  }),
};
