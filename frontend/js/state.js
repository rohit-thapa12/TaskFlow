// What the page currently shows. MongoDB, reached through the API, is the source of truth.
export const state = {
  user: null,
  projects: [],
  view: 'inbox', // inbox, today, upcoming, overdue, all or project
  projectId: null,
  status: '', // '', 'true' or 'false', sent as ?completed=
  search: '',
  sort: 'createdAt',
  tasks: [],
  today: null, // the date used for the last request
  selecting: false,
  selected: new Set(),
};

export const currentProject = () =>
  state.projects.find((project) => project.id === state.projectId);
