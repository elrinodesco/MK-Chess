CXX ?= g++
CXXFLAGS ?= -O3 -march=native -std=c++17 -Wall -Wextra -DNDEBUG
LDFLAGS ?= -pthread
SRC = src/bitboard.cpp src/position.cpp src/eval.cpp src/search.cpp
EXE ?= mkchess

all: $(EXE)

$(EXE): $(SRC) src/main.cpp src/*.h
	$(CXX) $(CXXFLAGS) -o $@ $(SRC) src/main.cpp $(LDFLAGS)

clean:
	rm -f $(EXE)

.PHONY: all clean
