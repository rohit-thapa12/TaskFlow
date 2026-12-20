// The API exposes MongoDB's _id as a string called "id" and hides internal fields.
const INTERNAL_FIELDS = [
  '_id',
  '__v',
  'owner',
  'passwordHash',
  'sessionVersion',
  'recurredFrom',
  'hasRecurred',
];

export const publicJson = {
  transform(doc, ret) {
    const result = { id: String(ret._id), ...ret };
    for (const field of INTERNAL_FIELDS) delete result[field];
    return result;
  },
};
