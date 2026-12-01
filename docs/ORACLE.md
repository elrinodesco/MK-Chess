# Servidor gratis en Oracle Cloud

Oracle da gratis, para siempre, un servidor ARM de hasta **4 núcleos y 24 GB de RAM**.
Ese servidor cumple dos funciones: juega partidas para el motor las 24 horas y recibe las
partidas de los voluntarios.

Lo que hay que saber antes:
- Piden una **tarjeta de crédito** para verificar identidad. No cobran mientras uses solo recursos "Always Free".
- A veces dice **"Out of capacity"** al crear el servidor ARM. Es normal: se reintenta más tarde u otro día.

## 1. Crear la cuenta
1. Entrá a <https://signup.cloud.oracle.com> y creá la cuenta (plan **Free Tier**).
2. Como "Home Region" elegí una cercana (por ejemplo **Brazil East (São Paulo)** o **Chile Central (Santiago)**). No se puede cambiar después.

## 2. Crear el servidor
1. Menú ☰ → **Compute** → **Instances** → **Create instance**.
2. **Image and shape** → *Edit*:
   - Image: **Canonical Ubuntu 24.04**.
   - Shape: *Change shape* → **Ampere** → `VM.Standard.A1.Flex` → **4 OCPUs** y **24 GB**.
3. **Networking**: dejá que cree una red nueva y que asigne **IP pública**.
4. **Add SSH keys**: elegí **Generate a key pair for me** y descargá la clave privada (archivo `.key`). Guardala bien.
5. **Create**. En un par de minutos queda en verde ("Running"). Anotá la **Public IP address**.

## 3. Abrir el puerto 8080
1. En la página del servidor: **Subnet** (link) → **Security Lists** → la lista por defecto → **Add Ingress Rules**.
2. Source CIDR `0.0.0.0/0`, IP Protocol **TCP**, Destination Port Range **8080** → **Add**.

## 4. Instalar MK Chess (un solo comando)
1. En la consola de Oracle, arriba a la derecha, abrí **Cloud Shell** (ícono `>_`). Así no necesitás computadora propia.
2. Subí la clave `.key` al Cloud Shell (menú ⚙ del Cloud Shell → *Upload*) y ejecutá:
   ```sh
   chmod 600 ssh-key-*.key
   ssh -i ssh-key-*.key ubuntu@TU_IP
   ```
3. Ya dentro del servidor:
   ```sh
   curl -sL https://raw.githubusercontent.com/elrinodesco/MK-Chess/main/red/instalar_servidor.sh | sudo bash
   ```
4. Al final muestra **SERVIDOR_URL** y **CLAVE_LOTE**.

## 5. Conectar el servidor con el entrenamiento
En GitHub: repo → **Settings** → **Secrets and variables** → **Actions**:
- Pestaña **Variables** → *New repository variable*: `SERVIDOR_URL` = `http://TU_IP:8080`
- Pestaña **Secrets** → *New repository secret*: `CLAVE_LOTE` = la clave que mostró el instalador

Desde la ronda siguiente, cada entrenamiento suma las partidas del servidor y de los voluntarios.
Para ver cuántas llegaron: `http://TU_IP:8080/estado`.

## Mantenimiento
- Actualizar el motor del servidor: repetir el comando del paso 4.3.
- Ver si está funcionando: `systemctl status mkchess-servidor mkchess-voluntario`.
