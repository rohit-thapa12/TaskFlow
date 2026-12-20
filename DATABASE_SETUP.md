# Database and environment setup

TaskFlow needs a MongoDB server. Use one on your computer or a free one on MongoDB Atlas. You do not need to create a database or collections: they appear when the app first starts.

## Option 1: MongoDB on your computer

1. Install [MongoDB Community Server](https://www.mongodb.com/try/download/community). On Windows, keep **Install MongoD as a Service** selected so it starts with the computer.
2. Check that it is running.

   Windows (PowerShell):

   ```
   Test-NetConnection 127.0.0.1 -Port 27017
   ```

   macOS or Linux:

   ```
   nc -zv 127.0.0.1 27017
   ```

3. Keep this line in `backend/.env`:

   ```
   MONGODB_URI=mongodb://127.0.0.1:27017/taskflow_app
   ```

If you have Docker, this replaces steps 1 and 2:

```
docker run -d --name taskflow-mongo -p 127.0.0.1:27017:27017 -v taskflow-data:/data/db mongo:8
```

## Option 2: MongoDB Atlas

1. Create an account at [mongodb.com/atlas](https://www.mongodb.com/atlas) and create a free cluster.
2. Under **Database Access**, add a database user with a password and the **Read and write to any database** role.
3. Under **Network Access**, add your current IP address.
4. On the cluster, choose **Connect**, then **Drivers**, and copy the connection string.
5. Put it in `backend/.env` with your user name and password, and add `taskflow_app` before the `?`:

   ```
   MONGODB_URI=mongodb+srv://USER:PASSWORD@CLUSTER.mongodb.net/taskflow_app?retryWrites=true&w=majority
   ```

If the password contains characters such as `@`, `:`, `/` or `#`, encode it first:

```
node -p "encodeURIComponent('your password')"
```

## Environment variables

In the `backend` folder, copy `.env.example` to `.env`. Git ignores `.env`, so your secrets stay on your computer.

| Variable | Required | Meaning |
| --- | --- | --- |
| `MONGODB_URI` | yes | Connection string, including the database name |
| `JWT_SECRET` | yes | Random text of at least 32 characters that signs and checks the login tokens. Changing it logs everyone out |
| `PORT` | no | Web address port, 4000 by default |
| `NODE_ENV` | no | `production` turns on Secure cookies, which need HTTPS |
| `TRUST_PROXY` | no | Number of reverse proxies in front of the app, 0 by default. Most hosting services need 1 |
| `TEST_MONGODB_URI` | no | Server for `npm test`, `mongodb://127.0.0.1:27017` by default |

### The token key

1. Generate a random key:

   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

2. Put it in `backend/.env`, with no spaces or quotes:

   ```
   JWT_SECRET=paste-the-key-here
   ```

The server does not start without a key of at least 32 characters. Never commit or share it: anyone who has it can log in as any user.

## Connection proof

Output of `npm start`. The first line is printed only after MongoDB has accepted the connection and the indexes exist:

```
Connected to MongoDB: database "taskflow_app" on 127.0.0.1
TaskFlow is running at http://localhost:4000
```

A task created on the dashboard, read directly from the `tasks` collection of a test database:

```
{
  _id: new ObjectId('6b27a1062801c6b10740b4a6'),
  owner: new ObjectId('6b27a0de2801c6b10740b4a1'),
  title: 'Submit the TaskFlow project',
  description: 'Frontend, backend and setup guide in one repository.',
  isCompleted: false,
  dueDate: '2026-12-27',
  ...
  createdAt: 2026-12-20T09:33:58.540Z,
  updatedAt: 2026-12-20T09:33:58.540Z
}
```

To check it yourself, add a task, refresh the page, and open the `tasks` collection in MongoDB Compass.

## What is stored

| Collection | Contents |
| --- | --- |
| `users` | Name, email, password hash and theme |
| `projects` | Name, color and owner |
| `tasks` | Tasks with their checklists, and the owner |

To look at the data, open the same connection string in [MongoDB Compass](https://www.mongodb.com/products/tools/compass).

## Troubleshooting

| Problem | Solution |
| --- | --- |
| `MONGODB_URI is missing` | Create `.env` in the same folder as `package.json` |
| `JWT_SECRET must be at least 32 characters` | Generate one with the command in `.env.example` |
| `connect ECONNREFUSED 127.0.0.1:27017` | MongoDB is not running. On Windows, open **Services** and start **MongoDB Server** |
| `connect ECONNREFUSED ::1:27017` | Use `127.0.0.1` instead of `localhost` in `MONGODB_URI` |
| `bad auth` or `Authentication failed` | Check the database user's name and password, and encode special characters. This is not your Atlas website login |
| Atlas times out or reports `Could not connect to any servers` | Add your current IP address under **Network Access**. It can change when you switch networks |
| `querySrv ENOTFOUND` or `ECONNREFUSED` | Check the cluster name. Some networks block this DNS lookup, so try another network |
| `listen EADDRINUSE` | Another program uses the port. Change `PORT` in `.env` |
| Login seems to work, but you are logged out when you refresh | `NODE_ENV=production` is set without HTTPS|
