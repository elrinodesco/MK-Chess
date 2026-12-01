# Ayudar a entrenar MK Chess

Tu computadora juega partidas del motor contra sí mismo y las manda al servidor.
En la próxima ronda de entrenamiento el motor aprende de ellas.

1. Instalá **Python 3** (<https://www.python.org/downloads/>; en Windows marcá "Add Python to PATH").
2. Descargá [`voluntario.py`](https://github.com/elrinodesco/MK-Chess/releases/download/motor-ultimo/voluntario.py).
3. Abrí una terminal en la carpeta donde lo bajaste y ejecutá:
   ```sh
   python voluntario.py --servidor http://IP_DEL_SERVIDOR:8080 --nombre TuNombre
   ```
   (en Mac/Linux puede ser `python3` en vez de `python`)

Por defecto usa todos los núcleos menos uno. Para usar menos: `--nucleos 2`. Para frenarlo: **Ctrl+C**.

Qué hace exactamente: descarga el motor compilado (o lo compila si tu sistema no tiene versión lista),
descarga los pesos más recientes, juega partidas durante 10 minutos, las comprime y las envía.
No lee ni envía nada más de tu computadora.

Seguridad del entrenamiento: el servidor solo acepta líneas con formato de posición válido, y
ninguna versión nueva del motor se adopta sin antes ganarle a la actual en un match. Datos malos
pueden hacer perder una ronda, pero no empeorar el motor.
