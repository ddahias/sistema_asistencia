const mysql = require('mysql2');

const pool = mysql.createPool({
    host: 'localhost',
    user: 'root',      //-- Cambia esto si tienes contraseña en MySQL
    password: '',      //-- Coloca aquí tu contraseña de MySQL si usas
    database: 'sistema_asistencia',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

module.exports = pool.promise();