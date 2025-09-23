/** @format */

import { Server } from 'socket.io';

let connection
export const connectToSocket = (server) => {
  const io = new Server(server);
  return io;
};
