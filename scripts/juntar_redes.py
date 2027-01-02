#!/usr/bin/env python3
"""Junta varias redes hermanas (entrenadas desde la misma) promediando sus pesos.

uso: juntar_redes.py <salida.nnue> <red de main> <red1> [red2 ...]
Cada red termina con un poco de ruido propio; el promedio lo cancela y se equivoca menos que cualquiera sola.
Prueba varias mezclas con la mitad de las posiciones de las 4 rondas más nuevas y mide la elegida con la otra mitad.
La última línea que escribe es "probar" si se equivoca menos que la de main, o "igual" si no.
Solo sirve para redes del formato 4. Las rondas de medición no tienen que haberse usado para entrenarlas
(scripts/entrenar_gpu.py --medir 4).
"""
import itertools, struct, sys
import numpy as np, torch
import entrenar_gpu as eg

# cuánto tiene que bajar el error para gastar una prueba. De v24 a v25 (+8,9 ± 6,1 ELO) bajó 0,00011;
# una mezcla que bajó 0,00007 dio +1,3 ± 6,0
MINIMO = 0.00005
LOTE = 16384


def forma(ruta):
    """Neuronas, cubos de rey y activación (1 = al cuadrado): para juntarlas, las redes tienen que coincidir."""
    with open(ruta, "rb") as f:
        return struct.unpack("<IIII", f.read(20)[4:])[1:]


def leer(ruta):
    """Pesos con la suma ya hecha (peso común + cubo), que es lo que usa el motor."""
    r = eg.leer_nnue(ruta)["red"]
    assert "c1" not in r, f"{ruta}: solo se juntan redes del formato 4"
    w = r["w1.weight"].clone()
    w[:-1] += r["f1.weight"][:-1].repeat(eg.KB, 1)
    return w, r["b1"], r["w2"], r["b2"]


def mezclar(redes, pesos):
    return [sum(k * r[i] for k, r in zip(pesos, redes)) for i in range(4)]


def error(red, lotes, cuadrado):
    w, b1, w2, b2 = red
    tot = n = 0
    with torch.no_grad():
        for vistas, cub, y in lotes:
            h = torch.cat([torch.clamp(torch.nn.functional.embedding_bag(f, w, mode="sum") + b1, 0, 1) for f, _ in vistas], 1)
            if cuadrado:
                h = h * h
            tot += ((torch.sigmoid((h * w2[cub]).sum(1) + b2[cub]) - y) ** 2).sum().item()
            n += len(y)
    return tot / n


def guardar(red, ruta, cuadrado):
    w, b1, w2, b2 = red
    m = eg.Red(w.shape[1], cuadrado=cuadrado)
    m.load_state_dict({"w1.weight": w, "f1.weight": torch.zeros(769, w.shape[1]), "b1": b1, "w2": w2, "b2": b2})
    eg.exportar(m, ruta)


def candidatas(n):
    """Pesos a probar: la red de main con 0 a 0,4 y el resto repartido parejo entre 1, 2, ... o todas las nuevas."""
    for cuantas in range(1, n + 1):
        for grupo in itertools.combinations(range(n), cuantas):
            for base in (0, 0.2, 0.3, 0.4):
                yield (base, *((1 - base) / cuantas if i in grupo else 0 for i in range(n)))


def main():
    salida, rutas = sys.argv[1], sys.argv[2:]
    assert 2 <= len(rutas) <= 5, "hacen falta la red de main y entre 1 y 4 redes nuevas"
    if len({forma(r) for r in rutas}) > 1:   # main cambió de tipo de red mientras se entrenaban estas
        print("las redes son de distinto tipo: no se pueden juntar")
        print("igual"); return
    _, cubos, cuadrado = forma(rutas[0])
    eg.usar_cubos(cubos)
    redes = [leer(r) for r in rutas]
    rondas = sorted(eg.bajar_lista("datos-red"), key=lambda x: int(x[0].split("_")[1].split(".")[0]))[-4:]
    d = eg.cargar_directo(rondas, 20_000_000)
    d = d[::max(1, len(d) // 800_000)].copy()
    lotes = [eg.a_tensores(d[i:i + LOTE], "cpu") for i in range(0, len(d), LOTE)]
    elegir, medir = lotes[::2], lotes[1::2]
    for ruta, red in zip(rutas, redes):
        print(f"{ruta}: error {error(red, medir, cuadrado):.6f}", flush=True)
    e, pesos = min((error(mezclar(redes, p), elegir, cuadrado), p) for p in candidatas(len(redes) - 1))
    print("mezcla elegida:", ", ".join(f"{p:.2f} de {r}" for p, r in zip(pesos, rutas) if p), flush=True)
    guardar(mezclar(redes, pesos), salida, cuadrado)
    antes, ahora = error(redes[0], medir, cuadrado), error(leer(salida), medir, cuadrado)
    print(f"error de main {antes:.6f}, de la mezcla {ahora:.6f}")
    print("probar" if antes - ahora >= MINIMO else "igual")


if __name__ == "__main__":
    main()
