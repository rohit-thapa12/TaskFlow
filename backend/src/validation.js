import { z } from 'zod';
import { HttpError } from './middleware/errors.js';

// Returns the cleaned value, or throws a 400 error that names each bad field.
export function validate(schema, value) {
  const result = schema.safeParse(value ?? {});
  if (result.success) return result.data;

  const fields = {};
  let message = 'Please check the highlighted fields';
  for (const issue of result.error.issues) {
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) fields[[...issue.path, key].join('.')] = 'Unknown field';
    } else if (issue.path.length) {
      fields[issue.path.join('.')] ??= issue.message;
    } else {
      message = issue.message;
    }
  }
  throw new HttpError(400, message, fields);
}

// Updates accept the same fields under the same rules, but need at least one.
const updateOf = (schema) =>
  schema
    .partial()
    .refine((body) => Object.keys(body).length > 0, 'Provide at least one field to update');

const requiredText = (label, max) =>
  z
    .string(`${label} must be text`)
    .trim()
    .min(1, `${label} is required`)
    .max(max, `${label} must be at most ${max} characters`);

const objectId = z.string('Invalid ID').regex(/^[0-9a-f]{24}$/i, 'Invalid ID');
const calendarDate = z.iso
  .date('Use a real date in YYYY-MM-DD format')
  .refine((date) => date >= '1900-01-01', 'Use a year from 1900 onwards');
const boolean = z.boolean('Must be true or false');

export const idParams = z.object({ id: objectId });

// ---------- Accounts ----------

const email = z
  .string('Email is required')
  .trim()
  .toLowerCase()
  .max(254, 'Email is too long')
  .pipe(z.email('Enter a valid email address'));

const newPassword = z
  .string('Password is required')
  .min(8, 'Use at least 8 characters')
  // bcrypt ignores everything after 72 bytes.
  .refine((value) => Buffer.byteLength(value) <= 72, 'Password is too long (72 bytes at most)');

const currentPassword = z
  .string('Enter your current password')
  .min(1, 'Enter your current password');

const passwordsMatch = [
  (body) => body.password === body.confirmPassword,
  { path: ['confirmPassword'], message: 'Passwords do not match' },
];

export const registerBody = z
  .strictObject({
    name: requiredText('Display name', 50),
    email,
    password: newPassword,
    confirmPassword: z.string('Confirm your password'),
  })
  .refine(...passwordsMatch);

export const loginBody = z.strictObject({
  email,
  password: z.string('Password is required').min(1, 'Password is required'),
});

export const profileBody = updateOf(
  z.strictObject({
    name: requiredText('Display name', 50),
    email,
    theme: z.enum(['light', 'dark', 'system'], 'Choose light, dark or system'),
    currentPassword,
  }),
);

export const passwordBody = z
  .strictObject({
    currentPassword,
    password: newPassword,
    confirmPassword: z.string('Confirm your password'),
  })
  .refine(...passwordsMatch);

// ---------- Projects ----------

export const projectBody = z.strictObject({
  name: requiredText('Project name', 50),
  color: z
    .string('Invalid color')
    .regex(/^#[0-9a-f]{6}$/i, 'Use a color like #4f6bed')
    .optional(),
});
export const projectUpdateBody = updateOf(projectBody);

// ---------- Tasks ----------

// No .default() here: defaults belong to the Mongoose model, otherwise an
// update would reset every field the client left out.
const taskFields = z.strictObject({
  title: requiredText('Title', 100),
  description: z
    .string('Description must be text')
    .trim()
    .max(5000, 'Description must be at most 5000 characters')
    .optional(),
  isCompleted: boolean.optional(),
  dueDate: calendarDate.nullable().optional(),
  repeat: z.enum(['none', 'daily', 'weekly'], 'Choose none, daily or weekly').optional(),
  priority: z
    .literal([1, 2, 3, 4], 'Priority must be 1 (high), 2 (medium), 3 (low) or 4 (none)')
    .optional(),
  tags: z
    .array(requiredText('Tag', 30).toLowerCase(), 'Tags must be a list')
    .max(10, 'Use at most 10 tags')
    .transform((tags) => [...new Set(tags)])
    .optional(),
  projectId: objectId.nullable().optional(),
  checklist: z
    .array(
      z.strictObject({
        text: requiredText('Checklist item', 200),
        isCompleted: boolean.optional(),
      }),
      'Checklist must be a list',
    )
    .max(50, 'Use at most 50 checklist items')
    .optional(),
});
export const taskBody = taskFields;
export const taskUpdateBody = updateOf(taskFields);

export const taskQuery = z
  .strictObject({
    completed: z.enum(['true', 'false'], 'Must be true or false').optional(),
    view: z
      .enum(['inbox', 'today', 'upcoming', 'overdue'], 'Unknown view')
      .optional(),
    projectId: objectId.optional(),
    q: z.string('Invalid search').trim().max(100, 'Search is too long').optional(),
    sort: z
      .enum(['dueDate', 'priority', 'createdAt'], 'Sort by dueDate, priority or createdAt')
      .optional(),
    today: calendarDate.optional(),
  })
  .refine((query) => query.today || !['today', 'upcoming', 'overdue'].includes(query.view), {
    path: ['today'],
    message: "Send the user's current date as YYYY-MM-DD for this view",
  });

export const bulkBody = z.strictObject({
  action: z.enum(['complete', 'reopen', 'delete'], 'Choose complete, reopen or delete'),
  ids: z
    .array(objectId, 'ids must be a list')
    .min(1, 'Select at least one task')
    .max(1000, 'Select at most 1000 tasks')
    .transform((ids) => [...new Set(ids.map((id) => id.toLowerCase()))]),
});
