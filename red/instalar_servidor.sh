#!/usr/bin/env bash
# Instala el servidor de MK Chess en un servidor Ubuntu (por ejemplo, Oracle Cloud gratis).
# Deja corriendo, como servicios que arrancan solos:
#   - mkchess-servidor:   recibe partidas de voluntarios en el puerto 8080
#   - mkchess-voluntario: este mismo servidor juega partidas con todos sus nucleos
# Uso:  curl -sL https://raw.githubusercontent.com/elrinodesco/MK-Chess/main/red/instalar_servidor.sh | sudo bash
set -euo pipefail
DIR=/opt/mkchess
echo "== Instalando dependencias =="
apt-get update -qq
apt-get install -y -qq git g++ make python3 curl iptables-persistent >/dev/null || apt-get install -y -qq git g++ make python3 curl

echo "== Descargando y compilando el motor =="
if [ -d $DIR/.git ]; then git -C $DIR pull -q; else git clone -q https://github.com/elrinodesco/MK-Chess.git $DIR; fi
make -C $DIR -s
useradd -r -s /usr/sbin/nologin mkchess 2>/dev/null || true
mkdir -p $DIR/recibidos /home/mkchess
chown -R mkchess $DIR/recibidos /home/mkchess
usermod -d /home/mkchess mkchess || true

CLAVE_FILE=$DIR/clave_lote.txt
[ -f $CLAVE_FILE ] || head -c 24 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' > $CLAVE_FILE
chmod 600 $CLAVE_FILE
CLAVE=$(cat $CLAVE_FILE)
NUCLEOS=$(nproc)

echo "== Creando servicios =="
cat > /etc/systemd/system/mkchess-servidor.service <<UNIT
[Unit]
Description=MK Chess - servidor de voluntarios
After=network-online.target
[Service]
User=mkchess
WorkingDirectory=$DIR
Environment=PUERTO=8080 CARPETA=$DIR/recibidos CLAVE_LOTE=$CLAVE
ExecStart=/usr/bin/python3 $DIR/red/servidor.py
Restart=always
[Install]
WantedBy=multi-user.target
UNIT
cat > /etc/systemd/system/mkchess-voluntario.service <<UNIT
[Unit]
Description=MK Chess - partidas en este servidor
After=mkchess-servidor.service
[Service]
User=mkchess
Nice=10
ExecStart=/usr/bin/python3 $DIR/red/voluntario.py --servidor http://127.0.0.1:8080 --nombre servidor-oracle --nucleos $NUCLEOS
Restart=always
RestartSec=30
[Install]
WantedBy=multi-user.target
UNIT
# el voluntario local usa el motor compilado aca (sirve tambien en procesadores ARM)
mkdir -p /home/mkchess/.mkchess-voluntario
cp $DIR/mkchess /home/mkchess/.mkchess-voluntario/mkchess
chown -R mkchess /home/mkchess

echo "== Abriendo el puerto 8080 en el firewall del servidor =="
iptables -C INPUT -p tcp --dport 8080 -j ACCEPT 2>/dev/null || iptables -I INPUT 5 -p tcp --dport 8080 -j ACCEPT
command -v netfilter-persistent >/dev/null && netfilter-persistent save >/dev/null || true

systemctl daemon-reload
systemctl enable --now mkchess-servidor mkchess-voluntario
sleep 2
IP=$(curl -s --max-time 5 https://api.ipify.org || echo "TU_IP")
echo
echo "================ LISTO ================"
echo "Servidor:     http://$IP:8080"
echo "Probar:       http://$IP:8080/estado"
echo "Nucleos jugando partidas: $NUCLEOS"
echo
echo "Cargá estos dos datos en GitHub (Settings > Secrets and variables > Actions):"
echo "  Variable  SERVIDOR_URL = http://$IP:8080"
echo "  Secreto   CLAVE_LOTE   = $CLAVE"
echo "======================================="
