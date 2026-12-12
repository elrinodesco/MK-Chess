// MK Chess - números de la búsqueda que se pueden ajustar solos (SPSA, paso 4 del plan)
//
// Cada AJUSTE es un entero con su valor, mínimo, máximo y paso de prueba. Aparecen como opciones UCI
// (setoption name <nombre> value <n>) y scripts/spsa.py los ajusta jugando miles de partidas cortas.
#pragma once
#include <string>
#include <vector>

struct Ajuste {
    const char* nombre;
    int* valor;
    int min, max;
    double paso;   // cuánto se mueve el valor en cada prueba de SPSA
};

std::vector<Ajuste>& ajustes();

struct RegistroAjuste {
    RegistroAjuste(const char* n, int* v, int lo, int hi, double paso) { ajustes().push_back({n, v, lo, hi, paso}); }
};

#define AJUSTE(n, v, lo, hi, paso) \
    int n = v;                     \
    static RegistroAjuste reg_##n(#n, &n, lo, hi, paso)

// cambia un ajuste por nombre; devuelve false si no existe
bool cambiar_ajuste(const std::string& nombre, int valor);
