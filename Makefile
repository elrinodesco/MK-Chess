CXX ?= g++
CXXFLAGS ?= -O3 -march=native -std=c++17 -Wall -Wextra -DNDEBUG
LDFLAGS ?= -pthread
SRC = src/bitboard.cpp src/position.cpp src/eval.cpp src/search.cpp src/nnue.cpp src/juego.cpp src/humano.cpp src/nivel.cpp src/learn.cpp
EXE ?= mkchess

all: $(EXE)

$(EXE): $(SRC) src/main.cpp src/*.h
	$(CXX) $(CXXFLAGS) -o $@ $(SRC) src/main.cpp $(LDFLAGS)

clean:
	rm -f $(EXE)

.PHONY: all clean

# Version para el navegador (requiere los paquetes wasi-libc y libc++-dev-wasm32)
WASM_SRC = src/bitboard.cpp src/position.cpp src/eval.cpp src/search.cpp src/nnue.cpp src/juego.cpp src/humano.cpp src/nivel.cpp src/wasm_api.cpp
wasm: site/mkchess.wasm

site/mkchess.wasm: $(WASM_SRC) src/*.h
	clang++ --target=wasm32-wasi -O3 -std=c++17 -fno-exceptions -DNDEBUG -mexec-model=reactor \
		-Wl,--strip-all -Wl,-z,stack-size=16777216 -o $@ $(WASM_SRC) -lc++abi

.PHONY: wasm
