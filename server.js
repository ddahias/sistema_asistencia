const express = require('express');
const path = require('path');
const db = require('./config/database');
const fileUpload = require('express-fileupload');  

const app = express();
app.use(express.json());
app.use(fileUpload());
app.use(express.static(path.join(__dirname, 'public')));

let listadoTemporalEstudiantes = [];

// Diccionario estático e inmutable de asignaturas y semestres del pensum de la UNERG
const MAPA_SEMESTRES = {
    "PROGRAMACION I": "Semestre 3",
    "PROGRAMACION II": "Semestre 4",
    "PROGRAMACION III": "Semestre 5",
    "BASE DE DATOS": "Semestre 4",
    "ELECTIVA IV": "Semestre 5",
    "ELECTIVA V": "Semestre 6",
    "TRADUCTORES E INTERPRETE": "Semestre 7",
    "REDES": "Semestre 8",
    "LENGUAJE DE PROGRAMACION": "Semestre 8",
    "ELECTIVA DE AREA I": "Semestre 8",
    "ELECTIVA DE AREA II": "Semestre 9",
    "ELECTIVA DE AREA III": "Semestre 10"
};

// API 1: Verificar PIN
app.get('/api/verificar-sistema', async (req, res) => {
    try {
        const [rows] = await db.query('SELECT COUNT(*) as total FROM configuracion_sistema');
        res.json({ existePin: rows[0].total > 0 });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// API 2: Configurar PIN
app.post('/api/configurar-pin', async (req, res) => {
    const { pin } = req.body;
    if (!pin || pin.length !== 6) return res.status(400).json({ error: 'El PIN debe ser de 6 dígitos' });

    try {
        await db.query('INSERT INTO configuracion_sistema (pin_seguridad) VALUES (?)', [pin]);
        res.json({ success: true, message: 'PIN guardado con éxito' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// API 3: Login Docente
app.post('/api/login-docente', async (req, res) => {
    const { nombre, apellido, pin } = req.body;

    try {
        const [rows] = await db.query('SELECT pin_seguridad FROM configuracion_sistema ORDER BY id DESC LIMIT 1');
        if (rows.length === 0 || rows[0].pin_seguridad !== pin) {
            return res.status(401).json({ success: false, error: 'PIN incorrecto' });
        }

        await db.query('INSERT INTO registro_accesos_docente (nombre_docente, apellido_docente) VALUES (?, ?)', [nombre, apellido]);
        res.json({ success: true, message: 'Acceso autorizado' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// API 4: Procesamiento de texto extraído desde el Frontend
app.post('/api/cargar-listado-archivo', async (req, res) => {
    const { textoUnerg } = req.body;

    if (!textoUnerg || textoUnerg.trim() === '') {
        return res.status(400).json({ success: false, error: 'No se recibió texto legible del PDF.' });
    }

    try {
        let estudiantesExtraidos = [];
        let contadorLista = 1;

        const patronGlobal = /(?:V[- ]?)?(\d{7,8})[\s,]+([A-ZÁÉÍÓÚÑ\s,]{10,50})/g;
        let coincidencia;
        
        while ((coincidencia = patronGlobal.exec(textoUnerg)) !== null) {
            const cedula = coincidencia[1];
            let nombreCompleto = coincidencia[2].trim();

            if (
                nombreCompleto.includes("PROFESOR") || 
                nombreCompleto.includes("CARRERA") || 
                nombreCompleto.includes("UNIVERSIDAD") ||
                nombreCompleto.includes("ASIGNATURA") ||
                nombreCompleto.includes("SECCION")
            ) {
                continue;
            }

            nombreCompleto = nombreCompleto.replace(/\s+/g, ' ');

            if (!estudiantesExtraidos.some(e => e.cedula === cedula)) {
                estudiantesExtraidos.push({
                    nro_lista: contadorLista,
                    cedula: cedula,
                    nombres_apellidos: nombreCompleto
                });
                contadorLista++;
            }
        }

        if (estudiantesExtraidos.length === 0) {
            const lineas = textoUnerg.split('\n');
            const patronLinea = /(?:V[- ]?)?(\d{7,8})[\s,]+([A-ZÁÉÍÓÚÑ\s,]+)/i;

            lineas.forEach(linea => {
                const lineaLimpia = linea.trim();
                const coincide = lineaLimpia.match(patronLinea);

                if (coincide) {
                    const cedula = coincide[1];
                    let nombreCompleto = coincide[2].trim().replace(/\s+/g, ' ');

                    if (
                        !lineaLimpia.includes("PROFESOR") && 
                        !lineaLimpia.includes("CARRERA") && 
                        nombreCompleto.length > 8
                    ) {
                        if (!estudiantesExtraidos.some(e => e.cedula === cedula)) {
                            estudiantesExtraidos.push({
                                nro_lista: contadorLista,
                                cedula: cedula,
                                nombres_apellidos: nombreCompleto
                            });
                            contadorLista++;
                        }
                    }
                }
            });
        }

        if (estudiantesExtraidos.length === 0) {
            return res.status(400).json({
                success: false,
                error: 'No se pudieron extraer los alumnos. El formato no coincide con las sábanas de la UNERG.'
            });
        }

        listadoTemporalEstudiantes = estudiantesExtraidos;
        res.json({
            success: true,
            message: 'Listado oficial procesado con éxito.',
            total_estudiantes: listadoTemporalEstudiantes.length
        });

    } catch (error) {
        res.status(500).json({ success: false, error: 'Error interno del servidor: ' + error.message });
    }
});

// API 5: Vista previa
app.get('/api/vista-previa-listado', (req, res) => {
    res.json({ success: true, estudiantes: listadoTemporalEstudiantes });
});

// API 6: Activar Clase
app.post('/api/activar-clase', async (req, res) => {
    const { nombre_docente, asignatura, seccion } = req.body;
    const fechaActual = new Date().toISOString().slice(0, 10);
    const horaActual = new Date().toTimeString().slice(0, 8);
    const lapsoFijo = "2026-1"; 

    const llaveAsignatura = asignatura.toUpperCase().trim();
    const semestreDetectado = MAPA_SEMESTRES[llaveAsignatura] || "Semestre N/A";

    if (listadoTemporalEstudiantes.length === 0) {
        return res.status(400).json({ success: false, error: 'No hay ningún listado cargado para activar.' });
    }

    try {
        await db.query('DELETE FROM estudiantes_clase');

        const [claseResult] = await db.query(
            'INSERT INTO clases_activas (nombre_docente, asignatura, seccion, fecha, hora_inicio, lapso, semestre) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [nombre_docente, asignatura, seccion, fechaActual, horaActual, lapsoFijo, semestreDetectado]
        );
        const idClaseActiva = claseResult.insertId;

        const queryEstudiantes = 'INSERT INTO estudiantes_clase (cedula_estudiante, nro_lista, nombres_apellidos) VALUES ?';
        const valoresEstudiantes = listadoTemporalEstudiantes.map(est => [
            est.cedula,
            est.nro_lista,
            est.nombres_apellidos
        ]);

        await db.query(queryEstudiantes, [valoresEstudiantes]);

        res.json({
            success: true,
            message: '¡Clase Activada con éxito!',
            id_clase: idClaseActiva,
            lapso: lapsoFijo,
            maquina: semestreDetectado
        });

    } catch (error) {
        res.status(500).json({ error: 'Error al activar la clase: ' + error.message });
    }
});

// API 7: Registro de entrada (MODIFICADO PARA ORDEN DE LLEGADA CONSECUTIVO #01, #02...)
app.post('/api/kiosco/entrada', async (req, res) => {
    const { cedula, id_clase } = req.body;
    const horaActual = new Date().toTimeString().slice(0, 8);

    try {
        const [estudiante] = await db.query('SELECT * FROM estudiantes_clase WHERE cedula_estudiante = ?', [cedula]);
        if (estudiante.length === 0) {
            return res.status(404).json({ success: false, error: 'Cédula no encontrada en el listado.' });
        }

        const [yaRegistro] = await db.query('SELECT * FROM asistencias WHERE id_clase = ? AND cedula_estudiante = ?', [id_clase, cedula]);
        if (yaRegistro.length > 0) {
            return res.status(400).json({ success: false, error: 'Esta cédula ya registró su entrada.' });
        }

        // Contamos cuántos estudiantes ya han ingresado realmente para calcular el consecutivo exacto
        const [conteoAsistentes] = await db.query("SELECT COUNT(*) as ingresados FROM asistencias WHERE id_clase = ?", [id_clase]);
        const puestosOcupados = conteoAsistentes[0].ingresados;

        let equipoAsignado = '';
        if (puestosOcupados >= 20) {
            equipoAsignado = 'Sin Equipo';
        } else {
            const numeroSiguiente = puestosOcupados + 1;
            equipoAsignado = `#${numeroSiguiente.toString().padStart(2, '0')}`; // Genera #01, #02, #03... sin espacios internos
        }

        await db.query(
            'INSERT INTO asistencias (id_clase, cedula_estudiante, nro_equipo, hora_entrada) VALUES (?, ?, ?, ?)',
            [id_clase, cedula, equipoAsignado, horaActual]
        );

        res.json({
            success: true,
            message: '¡Asistente!',
            estudiante: estudiante[0].nombres_apellidos,
            pc: equipoAsignado
        });

    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// API 8: Salida individual
app.post('/api/kiosco/salida-individual', async (req, res) => {
    const { cedula, id_clase } = req.body;
    const horaActual = new Date().toTimeString().slice(0, 8);

    try {
        const [registro] = await db.query('SELECT * FROM asistencias WHERE id_clase = ? AND cedula_estudiante = ? AND hora_salida IS NULL', [id_clase, cedula]);
        if (registro.length === 0) {
            return res.status(404).json({ success: false, error: 'No se encontró una entrada activa.' });
        }

        await db.query('UPDATE asistencias SET hora_salida = ? WHERE id_clase = ? AND cedula_estudiante = ? AND hora_salida IS NULL', [horaActual, id_clase, cedula]);
        res.json({ success: true, message: 'Salida registrada con éxito.' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// API 9: Cierre de clase general (MODIFICADO PARA RETORNAR LOS EQUIPOS DE LA BASE DE DATOS)
app.post('/api/clase/cerrar-general', async (req, res) => {
    const { id_clase } = req.body;
    const horaActual = new Date().toTimeString().slice(0, 8);

    try {
        await db.query('UPDATE asistencias SET hora_salida = ? WHERE id_clase = ? AND hora_salida IS NULL', [horaActual, id_clase]);
        await db.query('UPDATE clases_activas SET hora_cierre = ? WHERE id_clase = ?', [horaActual, id_clase]);

        const [claseMeta] = await db.query('SELECT * FROM clases_activas WHERE id_clase = ?', [id_clase]);
        const [reporteFinal] = await db.query(`
            SELECT e.nro_lista, e.cedula_estudiante as ci, e.nombres_apellidos, 
                   IFNULL(a.nro_equipo, 'AUSENTE') as pc_asignada,
                   IFNULL(a.hora_entrada, '--:--') as entrada, IFNULL(a.hora_salida, '--:--') as salida
            FROM estudiantes_clase e
            LEFT JOIN asistencias a ON e.cedula_estudiante = a.cedula_estudiante AND a.id_clase = ?
            ORDER BY e.nro_lista ASC
        `, [id_clase]);

        listadoTemporalEstudiantes = [];

        res.json({
            success: true,
            meta: claseMeta[0],
            reporte: reporteFinal
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// API 10: Consultar historial de clases general o filtrado por docente
app.get('/api/historial-clases', async (req, res) => {
    const docente = req.query.docente;
    try {
        let query = 'SELECT id_clase, nombre_docente, asignatura, seccion, fecha, hora_inicio, lapso, semestre FROM clases_activas';
        let params = [];
        
        if (docente) {
            query += ' WHERE nombre_docente = ?';
            params.push(docente);
        }
        query += ' ORDER BY id_clase DESC';

        const [rows] = await db.query(query, params);
        res.json({ success: true, historial: rows, clases: rows });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// API 11: Registrar una falla en un equipo de laboratorio (UNIFICADA)
app.post('/api/reportar-equipo', async (req, res) => {
    const { id_clase, numero_equipo, descripcion_falla } = req.body;

    if (!numero_equipo || !descripcion_falla) {
        return res.status(400).json({ success: false, error: 'Faltan datos obligatorios.' });
    }

    try {
        const claseId = id_clase || null;
        await db.query(
            'INSERT INTO reportes_equipos (id_clase, numero_equipo, descripcion_falla) VALUES (?, ?, ?)',
            [claseId, numero_equipo, descripcion_falla]
        );
        res.json({ success: true, message: 'Reporte registrado con éxito.' });
    } catch (error) {
        res.status(500).json({ success: false, error: 'Error en la base de datos: ' + error.message });
    }
});

// API 12: Descargar CSV (MODIFICADA PARA MOSTRAR LA PC DE LA BD)
app.get('/api/clase/descargar-excel/:id_clase', async (req, res) => {
    const { id_clase } = req.params;
    try {
        const [claseInfo] = await db.query('SELECT * FROM clases_activas WHERE id_clase = ?', [id_clase]);
        if (claseInfo.length === 0) return res.status(404).send('Clase no encontrada.');
        const c = claseInfo[0];

        const [rows] = await db.query(`
            SELECT e.nro_lista, e.cedula_estudiante, e.nombres_apellidos, IFNULL(a.nro_equipo, 'AUSENTE') as pc, IFNULL(a.hora_entrada, '-') as entrada, IFNULL(a.hora_salida, '-') as salida
            FROM estudiantes_clase e
            LEFT JOIN asistencias a ON e.cedula_estudiante = a.cedula_estudiante AND a.id_clase = ?
            ORDER BY e.nro_lista ASC
        `, [id_clase]);

        let csvContent = "\uFEFF";
        csvContent += `UNIVERSIDAD NACIONAL EXPERIMENTAL RÓMULO GALLEGOS\nLISTADO DE ASISTENCIA\n\n`;
        csvContent += `PROFESOR:;${c.nombre_docente.toUpperCase()};ASIGNATURA:;${c.asignatura.toUpperCase()}\n`;
        csvContent += `SECCIÓN:;${c.seccion};FECHA:;${c.fecha.toISOString().slice(0,10)}\n\n`;
        csvContent += `NRO;CI;NOMBRES Y APELLIDOS;PC ASIGNADA;HORA ENTRADA;HORA SALIDA\n`;

        rows.forEach(row => {
            csvContent += `${row.nro_lista};${row.cedula_estudiante};${row.nombres_apellidos};${row.pc};${row.entrada};${row.salida};\n`;
        });

        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename=Asistencia_${c.seccion}.csv`);
        res.status(200).send(csvContent);
    } catch (error) {
        res.status(500).send('Error: ' + error.message);
    }
});

const PORT = 3000;
app.listen(PORT, () => {
    console.log(`✅ Servidor corriendo en http://localhost:${PORT}`);
});