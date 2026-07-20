const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 6e6 }); // allow images ~6MB
app.use(express.static('public'));

let settings = { roomName: 'Chatzy Room', joinPassword: 'letmein' };
let messages = [];          // {id, type, from, text, img, ts}
let knownUsers = {};        // email -> lastUsername (for rename detection)
let online = {};            // socket.id -> {username, email, isAdmin}

const sys = (text) => broadcastMsg({ type: 'system', text });
const broadcastMsg = (m) => {
  const msg = { id: Date.now() + Math.random(), ts: Date.now(), ...m };
  messages.push(msg);
  if (messages.length > 500) messages.shift();
  io.emit('message', msg);
};
const userList = () => Object.values(online).map(u => ({ username: u.username, isAdmin: u.isAdmin }));
const pushUsers = () => io.emit('userlist', userList());

io.on('connection', (socket) => {
  socket.on('join', ({ username, email, password }, cb) => {
    const raw = username || '';
    const isAdmin = /   $/.test(raw); // exactly-or-more: raw ends with 3+ trailing spaces
    username = raw.trim().slice(0, 24);
    email = (email || '').trim().toLowerCase();
    if (!username || !email) return cb({ error: 'Username and email required.' });
    if (password !== settings.joinPassword) return cb({ error: 'Wrong password.' });

    const prevName = knownUsers[email];
    if (prevName && prevName !== username) sys(`${prevName} is now known as ${username}`);
    knownUsers[email] = username;

    online[socket.id] = { username, email, isAdmin };
    socket.data = { username, email, isAdmin };
    cb({ ok: true, isAdmin, settings, history: messages });
    sys(`${username} joined the chat`);
    pushUsers();
  });

  socket.on('message', ({ text, img }) => {
    const u = online[socket.id];
    if (!u) return;
    broadcastMsg({ type: 'msg', from: u.username, text: (text || '').slice(0, 2000), img: img || null });
  });

  socket.on('admin:deleteMsg', (id) => {
    const u = online[socket.id]; if (!u || !u.isAdmin) return;
    messages = messages.filter(m => m.id !== id);
    io.emit('deleteMsg', id);
  });

  socket.on('admin:clearChat', () => {
    const u = online[socket.id]; if (!u || !u.isAdmin) return;
    messages = [];
    io.emit('clearChat');
    sys(`Chat cleared by ${u.username}`);
  });

  socket.on('admin:kick', (username) => {
    const u = online[socket.id]; if (!u || !u.isAdmin) return;
    for (const [sid, usr] of Object.entries(online)) {
      if (usr.username === username) {
        io.to(sid).emit('kicked');
        io.sockets.sockets.get(sid)?.disconnect(true);
      }
    }
  });

  socket.on('admin:updateSettings', (newSettings) => {
    const u = online[socket.id]; if (!u || !u.isAdmin) return;
    settings = { roomName: (newSettings.roomName || settings.roomName).slice(0, 60), joinPassword: newSettings.joinPassword || settings.joinPassword };
    io.emit('settingsUpdated', settings);
    sys(`Room settings updated by ${u.username}`);
  });

  socket.on('disconnect', () => {
    const u = online[socket.id];
    if (u) { delete online[socket.id]; sys(`${u.username} left the chat`); pushUsers(); }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Chatzy running on http://localhost:${PORT}`));
