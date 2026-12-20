// Fail before Next binds a socket, even when it preloads routes asynchronously.
import {configure} from './runtime.js'
import {connection} from './db.js'

configure(process.env)
connection()
