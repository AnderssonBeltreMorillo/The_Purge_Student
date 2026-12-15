import { createMatchRepository } from "./MatchRepository.js";
import { createUserRepository } from "./UserRepository.js";

export const userRepository = createUserRepository();
export const matchRepository = createMatchRepository();

export * from "./UserRepository.js";
export * from "./MatchRepository.js";
