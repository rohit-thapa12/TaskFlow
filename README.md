# TaskFlow

A minimalist task manager with private accounts, projects and checklists.

- **Frontend:** HTML, CSS and vanilla JavaScript (no build step)
- **Backend:** Node.js and Express
- **Database:** MongoDB with Mongoose

Express serves both the pages and the API from one address.

## Getting started

You need Node.js 22.9 or newer and a MongoDB server. [DATABASE_SETUP.md](DATABASE_SETUP.md) covers local MongoDB and Atlas.

1. Open the backend folder and install the dependencies:

   ```
   cd backend
   npm install
   ```

2. In `backend`, copy `.env.example` to `.env`. Set `JWT_SECRET` to the output of:

   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

3. Start the app, then open http://localhost:4000:

   ```
   npm start
   ```

The backend also serves the frontend, so there is nothing else to start. `npm run dev` does the same and restarts when a server file changes.

## Features

- **Accounts:** register, log in, log out, edit name and email, change password.
- **Tasks:** title, description, due date, priority, tags, project and checklist. Create, edit, duplicate, complete, reopen and delete.
- **Views:** task grids for Inbox, Today, Upcoming, Overdue, All tasks and one per project, each with search, sorting, a status filter and counters.
- **Bulk actions:** press **Select** to complete, reopen or delete several tasks.
- **Repeating tasks:** daily or weekly. Completing one creates the next.
- **Themes:** light, dark or system, saved to your profile.
- **Accessibility:** keyboard navigation, visible focus, screen reader announcements and support for reduced motion.

## Project structure

```
frontend/                 The website
  index.html              All screens: login, register, dashboard, profile
  css/                    Styles
  js/api.js               Every API call, and the login token
  js/app.js               Login, route protection, projects, profile
  js/tasks.js             The task grid and editor
backend/                  The REST API
  server.js               Reads the settings, connects to MongoDB, starts Express
  src/app.js              Builds the Express app
  src/tokens.js           Creates and checks JWTs
  src/config/             Database connection
  src/models/             Mongoose schemas: User, Project, Task
  src/routes/             URL to controller mapping
  src/controllers/        Request handling
  src/middleware/         Login check, rate limiting, error handling
  src/validation.js       Rules for every body, query string and ID
  test/                   Automated tests
postman/                  Postman collection
DATABASE_SETUP.md         Database, environment variables and connection proof
```

## How it works

### Due dates

A due date is a calendar day, not a moment in time. It is stored and sent as text, such as `"2026-03-08"`, and never converted between time zones, so it always shows the same day.

Only the user's device knows which day it is for them. For `today`, `upcoming` and `overdue`, the browser therefore sends its local date as `today=YYYY-MM-DD`:

| View | Contains |
| --- | --- |
| `today` | Due date equals `today`, finished or not |
| `upcoming` | Due date after `today`, unfinished only |
| `overdue` | Due date before `today`, unfinished only |

An open page checks the date every 30 seconds and refreshes the list after midnight.

### Identifiers

MongoDB stores each document's key as an ObjectId called `_id`. The API always calls it `id` and sends it as a 24-character string. Use it in URLs and in `projectId`. `_id` never appears in a response.

### Repeating tasks

The next task is due 1 or 7 days after the completed task's due date. Each occurrence can create only one successor, enforced by a unique database index. Reopening a task keeps its successor. To end a series, delete the next task or set Repeat to Never.

### Login tokens (JWT)

1. Registering or logging in returns a JWT that lasts 15 minutes. The page keeps it in memory and sends it with every request as `Authorization: Bearer <token>`.
2. The same response sets an HttpOnly cookie with a second JWT that lasts 7 days. Scripts cannot read it, and the API accepts it only at `POST /api/auth/refresh`, which returns a new 15-minute token. The page calls this when it opens and when a token expires, so refreshing the page keeps you logged in.
3. Without a valid login, every address leads to `#/login`.

Both tokens are signed with `JWT_SECRET`. Logging out deletes the cookie and the token in memory. A token copied before logout stays valid until it expires.

### Security

- Passwords are hashed with bcrypt.
- The cookie is HttpOnly and SameSite=Strict, and also Secure when `NODE_ENV=production`. Production therefore needs HTTPS.
- The cookie alone gives no access to tasks, so another website cannot act for a logged-in user.
- A password change makes the tokens of all other devices invalid.
- After 20 failed password checks, or 20 registration attempts, in 15 minutes, an IP address gets a 429 response. Counts are kept in memory, so they reset on restart.

### Loading and errors

- While a view loads, placeholder cards stand in for the tasks.
- A deleted task leaves the grid only after the server has confirmed the deletion.
- A failed request shows an error message and changes nothing on the page.

## API

Every route starts with `/api` and uses JSON. All routes except `register`, `login` and `refresh` need the header `Authorization: Bearer <token>`.

### Accounts

| Method | Route | Body | Success |
| --- | --- | --- | --- |
| POST | `/api/auth/register` | `name`, `email`, `password`, `confirmPassword` | 201 `{ user, token }` |
| POST | `/api/auth/login` | `email`, `password` | 200 `{ user, token }` |
| POST | `/api/auth/refresh` | | 200 `{ user, token }`, or 204 without a cookie |
| POST | `/api/auth/logout` | | 204 |
| GET | `/api/auth/me` | | 200 `{ user }` |
| PATCH | `/api/auth/me` | any of `name`, `email`, `theme`; a new `email` also needs `currentPassword` | 200 `{ user }` |
| POST | `/api/auth/password` | `currentPassword`, `password`, `confirmPassword` | 200 `{ user, token }` |

A user looks like `{ id, name, email, theme, createdAt, updatedAt }`. Passwords need at least 8 characters.

### Tasks

| Method | Route | Success |
| --- | --- | --- |
| POST | `/api/tasks` | 201 with the created task |
| GET | `/api/tasks` | 200 `{ tasks, counts }` |
| GET | `/api/tasks?completed=true` or `false` | 200 `{ tasks, counts }` |
| GET | `/api/tasks/:id` | 200 with the task |
| PATCH | `/api/tasks/:id` | 200 with the updated task |
| DELETE | `/api/tasks/:id` | 204 |
| POST | `/api/tasks/bulk` | 200 `{ affected }` |

Only `title` is required when creating a task. PATCH accepts any of the same fields, but at least one.

| Field | Rule | Default |
| --- | --- | --- |
| `title` | 1 to 100 characters after trimming | |
| `description` | up to 5000 characters | `""` |
| `isCompleted` | `true` or `false` | `false` |
| `dueDate` | `"YYYY-MM-DD"` or `null` | `null` |
| `repeat` | `"none"`, `"daily"` or `"weekly"`; repeating needs a `dueDate` | `"none"` |
| `priority` | `1` high, `2` medium, `3` low, `4` none | `4` |
| `tags` | up to 10, each up to 30 characters, saved in lowercase | `[]` |
| `projectId` | the ID of one of your projects, or `null` for the Inbox | `null` |
| `checklist` | up to 50 `{ text, isCompleted }`; PATCH replaces the whole list | `[]` |

Query options for the list, which can be combined:

| Option | Values |
| --- | --- |
| `completed` | `true`, `false` |
| `view` | `inbox`, `today`, `upcoming`, `overdue` |
| `today` | the user's date; required for `today`, `upcoming` and `overdue` |
| `projectId` | one of your projects |
| `q` | text to find in titles and descriptions |
| `sort` | `createdAt` (newest first, the default), `dueDate` (earliest first), `priority` (highest first) |

`counts` is `{ total, pending, completed }`. It respects every option except `completed`, so the numbers stay the same when you switch the status filter.

The bulk body is `{ "action": "complete" | "reopen" | "delete", "ids": ["..."] }`. If any ID is missing or belongs to someone else, the request returns 404 and changes nothing.

### Projects

| Method | Route | Body | Success |
| --- | --- | --- | --- |
| GET | `/api/projects` | | 200 with a list |
| POST | `/api/projects` | `name`, optional `color` such as `"#4f6bed"` | 201 with the project |
| PATCH | `/api/projects/:id` | `name`, `color` or both | 200 with the project |
| DELETE | `/api/projects/:id` | | 204; its tasks move to the Inbox |

### Errors

```json
{ "error": { "message": "Please check the highlighted fields", "fields": { "title": "Title is required" } } }
```

`fields` appears only when specific fields are wrong.

| Status | Meaning |
| --- | --- |
| 400 | Invalid input, including unknown fields and a wrong current password |
| 401 | Missing, invalid or expired token, or wrong login details |
| 404 | Not found, or owned by another user |
| 409 | Email already registered |
| 413 | Request body larger than 100 KB |
| 429 | Too many attempts |
| 500 | Unexpected server error |

## Testing

### Automated tests

With MongoDB running, in `backend`:

```
npm test
```

Each run creates a database named `taskflow_test_<random>` and drops it at the end. Your own data is not touched. Set `TEST_MONGODB_URI` in `.env` to use another server.

### Postman

1. Start the app.
2. In Postman, choose **Import** and select `postman/TaskFlow.postman_collection.json`.
3. Run the whole collection in order. It registers a new test account, and sends its token with every request.

If the app uses another address, change the collection's `baseUrl` variable. To send single requests, first run the **1. Log in** folder.

### Manual checklist

1. Register, then refresh the page. You stay logged in.
2. Add a task with a due date, priority and checklist. Edit it, refresh, and check that the date is the same.
3. Complete a task and switch between All, Pending and Completed. The counters stay the same.
4. Create a project, add a task to it, then delete the project. The task is in the Inbox.
5. Change your name and theme, then refresh.
6. Stop the server and try to complete a task. An error appears and the task stays unfinished.
7. Make the window as narrow as a phone and use the menu.
8. Use only the keyboard: Tab, Enter, Space, and Escape to close dialogs.
9. Turn on "reduce motion" in your system settings. Nothing slides or fades.
10. Log out and press Back. Your tasks are not shown.
11. While logged out, open http://localhost:4000/#/today. You are sent to the login page.
