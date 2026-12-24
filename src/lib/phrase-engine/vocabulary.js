/**
 * vocabulary.js — our own small dictionary of idiomatic figures.
 *
 * A figure is a shape, not a phrase: scale degrees in semitones from a moving root, so the same
 * figure plays in every key, over every matching chord and in every position. The composer puts it
 * inside a longer sentence, joins it to its surroundings and varies it; it is never a finished line.
 *
 *   on : 'key'   root = the tonic          (blues)
 *        'pent'  root = minor-pentatonic root of the working scale (rock, funk)
 *        'chord' root = the current chord, only for the qualities in q
 *   d  : semitones from the root · g / r : grid and rhythm (see readPattern) · w : weight
 *   a  : technique per note  b1 b2 bend up into it by 1 / 2 semitones · r release into it · c quarter-tone curl
 *        h p s hammer / pull / slide from the previous note · g slide in from below · v vibrato · . short
 *   x  : second voice per note, semitones from that note
 *   need : pitch class (from the tonic) that must belong to the chord · fl : blues colour
 */
import { readPattern } from './rhythm.js'

const raw = {
  blues: [
    { id: 'reach_five', on: 'key', d: [19, 19, 15, 12], g: 3, r: 'x-x x-x', a: { 0: 'b2', 3: 'v' }, w: 1.3 },
    { id: 'curl_home', on: 'key', d: [15, 12, 10, 12], g: 3, r: 'xxx x--', a: { 0: 'c', 1: 'p', 3: 'v' }, w: 1.3 },
    { id: 'low_curl', on: 'key', d: [3, 0, 3, 0, -2, 0], g: 3, r: 'x-x x-x x-x', a: { 0: 'c', 2: 'c', 5: 'v' } },
    { id: 'climb_curl', on: 'key', d: [10, 12, 15, 15, 12], g: 3, r: 'x-x x-x x--', a: { 2: 'c', 4: 'v' } },
    { id: 'box_fall', on: 'key', d: [12, 10, 7, 5, 3, 0], g: 3, r: 'xxx xxx', a: { 1: 'p', 3: 'p', 5: 'v' } },
    { id: 'flat_five_fall', on: 'key', d: [7, 6, 5, 3, 0], g: 3, r: 'xxx x-x', a: { 1: 'p', 2: 'p' }, w: 1.1 },
    { id: 'major_hello', on: 'key', d: [3, 4, 7, 9, 7], g: 3, r: 'xxx x-x', a: { 1: 'h' }, need: 4, fl: ['major', 'mix'], w: 1.5 },
    { id: 'sweet_third', on: 'key', d: [16, 12, 9, 12], g: 3, r: 'xxx x--', a: { 0: 'b2', 3: 'v' }, need: 4, fl: ['major', 'mix'], w: 1.6 },
    { id: 'six_five', on: 'key', d: [12, 9, 7, 9, 12], g: 3, r: 'x-x x-x x--', a: { 2: 'p', 3: 'h', 4: 'v' }, need: 4, fl: ['major', 'mix'], w: 1.3 },
    { id: 'pull_chain', on: 'key', d: [17, 15, 17, 15, 12, 10, 12], g: 3, r: 'xxx xxx x--', a: { 1: 'p', 3: 'p', 6: 'v' } },
    { id: 'siren', on: 'key', d: [19, 15, 12, 19, 15, 12], g: 3, r: 'xxx xxx', a: { 0: 'b2', 3: 'b2' } },
    { id: 'low_third', on: 'key', d: [0, 0, 3, 4, 0], g: 3, r: 'x-x x-x x--', a: { 2: 'g', 3: 'h' }, need: 4, fl: ['major', 'mix'], w: 1.2 },
    { id: 'over_the_top', on: 'key', d: [12, 15, 17, 18, 17, 15, 12], g: 3, r: 'xxx xxx x--', a: { 3: 'h', 4: 'p', 6: 'v' } },
    { id: 'quick_turn', on: 'key', d: [17, 19, 17, 15, 12, 10, 12], g: 6, r: 'xxxxxx x-----', a: { 1: 'b2', 2: 'r', 3: 'p', 5: 'p', 6: 'v' } },
    { id: 'two_strings', on: 'key', d: [7, 7, 10, 7], g: 3, r: 'x-x x-x', x: { 0: 5, 1: 5, 2: 5, 3: 5 }, w: 0.8 },
    { id: 'high_cry', on: 'key', d: [24, 22, 19, 22, 24], g: 3, r: 'x-x x-x x--', a: { 0: 'b2', 1: 'r', 4: 'v' } },
    { id: 'four_guide', on: 'key', d: [12, 9, 10, 9, 5], g: 3, r: 'x-x x-x x--', a: { 2: 'h', 3: 'p' }, need: 9, w: 1.5 },
    { id: 'reach_and_fall', on: 'key', d: [19, 17, 15, 12], g: 3, r: 'x-x x-x', a: { 0: 'b2', 1: 'r', 2: 'p', 3: 'v' } },
    { id: 'sixth_slide', on: 'key', d: [9, 12, 14, 12, 9, 7], g: 3, r: 'xxx xxx', a: { 0: 'g', 3: 'p' }, need: 4, fl: ['major', 'mix'], w: 1.1 },
    { id: 'lean_twice', on: 'key', d: [15, 15, 12, 10, 12], g: 3, r: 'x-- xxx x--', a: { 0: 'c', 1: 'c', 2: 'p', 4: 'v' } },
    { id: 'low_walk', on: 'key', d: [0, 3, 5, 6, 7], g: 3, r: 'x-x xxx', a: { 1: 'h', 4: 'v' } },
    { id: 'nine_home', on: 'key', d: [14, 16, 12], g: 3, r: 'x-x x--', a: { 1: 'h', 2: 'v' }, need: 4, fl: ['major', 'mix'], w: 1.1 },
    { id: 'minor_climb', on: 'key', d: [7, 10, 12, 15, 17, 15, 12], g: 3, r: 'xxx xxx x--', a: { 1: 'h', 3: 'h', 5: 'p', 6: 'v' } },
    { id: 'five_lead', on: 'key', d: [14, 11, 7, 10, 12], g: 3, r: 'x-x x-x x--', need: 11, w: 1.5 },
  ],
  jazz: [
    { id: 'm_3579', on: 'chord', q: ['min', 'hdim'], d: [3, 7, 10, 14], g: 2, r: 'xx xx', w: 1.2 },
    { id: 'm_1235', on: 'chord', q: ['min'], d: [0, 2, 3, 7], g: 2, r: 'xx xx' },
    { id: 'm_down', on: 'chord', q: ['min'], d: [14, 10, 7, 3], g: 2, r: 'xx xx' },
    { id: 'm_line', on: 'chord', q: ['min'], d: [12, 11, 10, 7], g: 2, r: 'xx xx' },
    { id: 'm_turn', on: 'chord', q: ['min'], d: [14, 15, 14, 12, 10, 7, 3, 5], g: 2, r: 'xx xx xx xx' },
    { id: 'm_roll', on: 'chord', q: ['min'], d: [3, 7, 10, 14, 12], g: 3, r: 'xxx x-x', a: { 1: 'h' }, w: 1.2 },
    { id: 'm_scale', on: 'chord', q: ['min'], d: [7, 9, 10, 12], g: 2, r: 'xx xx', w: 0.8 },
    { id: 'm_settle', on: 'chord', q: ['min'], d: [5, 3, 2, 0], g: 2, r: 'xx xx', w: 0.8 },
    { id: 'm_up', on: 'chord', q: ['min'], d: [0, 3, 7, 10], g: 2, r: 'xx xx' },
    { id: 'm_trip_fall', on: 'chord', q: ['min'], d: [15, 14, 12, 10, 7], g: 3, r: 'xxx x-x', a: { 1: 'p' } },
    { id: 'hd_up', on: 'chord', q: ['hdim'], d: [3, 6, 10, 12], g: 2, r: 'xx xx', w: 1.2 },
    { id: 'dim_up', on: 'chord', q: ['dim'], d: [0, 3, 6, 9], g: 2, r: 'xx xx' },
    { id: 'dim_down', on: 'chord', q: ['dim'], d: [12, 9, 6, 3], g: 2, r: 'xx xx' },
    { id: 'hd_down', on: 'chord', q: ['hdim'], d: [12, 10, 6, 3], g: 2, r: 'xx xx', w: 1.3 },
    { id: 'd_357b9', on: 'chord', q: ['dom'], d: [4, 7, 10, 13], g: 2, r: 'xx xx', w: 1.3, resolves: true },
    { id: 'd_alt_fall', on: 'chord', q: ['dom'], d: [15, 13, 12, 10], g: 2, r: 'xx xx', resolves: true },
    { id: 'd_bebop', on: 'chord', q: ['dom'], d: [12, 11, 10, 9, 7, 5, 4], g: 2, r: 'xx xx xx x-', w: 1.2 },
    { id: 'd_sharp5', on: 'chord', q: ['dom'], d: [4, 8, 10, 13], g: 2, r: 'xx xx', resolves: true, w: 0.8 },
    { id: 'd_1235', on: 'chord', q: ['dom'], d: [0, 2, 4, 7], g: 2, r: 'xx xx' },
    { id: 'd_roll', on: 'chord', q: ['dom'], d: [4, 7, 10, 14, 12], g: 3, r: 'xxx x-x', a: { 1: 'h' } },
    { id: 'd_dim_fall', on: 'chord', q: ['dom'], d: [13, 10, 7, 4], g: 2, r: 'xx xx', resolves: true },
    { id: 'd_chrom_up', on: 'chord', q: ['dom'], d: [4, 5, 6, 7], g: 2, r: 'xx xx', w: 0.8 },
    { id: 'd_six', on: 'chord', q: ['dom'], d: [12, 9, 7, 4], g: 2, r: 'xx xx', w: 0.8 },
    { id: 'd_blue', on: 'chord', q: ['dom'], d: [3, 4, 7, 10], g: 2, r: 'xx xx', a: { 1: 'h' } },
    { id: 'M_3579', on: 'chord', q: ['maj'], d: [4, 7, 11, 14], g: 2, r: 'xx xx' },
    { id: 'M_down', on: 'chord', q: ['maj'], d: [14, 11, 7, 4], g: 2, r: 'xx xx' },
    { id: 'M_roll', on: 'chord', q: ['maj'], d: [4, 7, 11, 14, 12], g: 3, r: 'xxx x-x', a: { 1: 'h' }, w: 1.2 },
    { id: 'M_open', on: 'chord', q: ['maj'], d: [2, 4, 7, 9], g: 2, r: 'xx xx' },
    { id: 'M_high', on: 'chord', q: ['maj'], d: [16, 14, 11, 7], g: 2, r: 'xx xx' },
    { id: 'M_root_ring', on: 'chord', q: ['maj'], d: [14, 11, 12, 7], g: 2, r: 'xx xx' },
    { id: 'M_ring', on: 'chord', q: ['maj'], d: [5, 3, 4, 7], g: 2, r: 'xx xx' },
    { id: 'M_six', on: 'chord', q: ['maj'], d: [12, 9, 7, 4, 2], g: 2, r: 'xx xx x-' },
    { id: 'M_five_ring', on: 'chord', q: ['maj'], d: [9, 6, 7, 4], g: 2, r: 'xx xx' },
  ],
  latin: [
    { id: 'l_M_fall', on: 'chord', q: ['maj'], d: [14, 11, 7, 9], g: 2, r: 'x- -x -x x-' },
    { id: 'l_M_float', on: 'chord', q: ['maj'], d: [7, 9, 14, 11], g: 2, r: 'x- xx -x' },
    { id: 'l_m_climb', on: 'chord', q: ['min', 'hdim'], d: [3, 7, 10, 14], g: 2, r: '.x -x x- -x' },
    { id: 'l_m_fall', on: 'chord', q: ['min'], d: [14, 10, 7, 3], g: 2, r: 'x- -x -x x-' },
    { id: 'l_m_nine', on: 'chord', q: ['min'], d: [12, 14, 10, 7], g: 2, r: 'xx -x -x' },
    { id: 'l_d_thirteen', on: 'chord', q: ['dom'], d: [9, 10, 14, 12], g: 2, r: 'x- xx -x' },
    { id: 'l_M_sing', on: 'chord', q: ['maj'], d: [11, 9, 7, 4], g: 2, r: '.x -x -x x-' },
    { id: 'l_M_roll', on: 'chord', q: ['maj'], d: [4, 7, 11, 14, 11], g: 3, r: 'xxx x-x', w: 0.8 },
    { id: 'l_m_sway', on: 'chord', q: ['min'], d: [7, 10, 9, 7], g: 2, r: 'x- -x x- x-' },
    { id: 'l_m_roll', on: 'chord', q: ['min', 'hdim'], d: [12, 10, 7, 10, 3], g: 2, r: 'xx -x xx', w: 0.9 },
    { id: 'l_d_run', on: 'chord', q: ['dom'], d: [10, 9, 7, 5, 4], g: 2, r: 'xx -x xx' },
    { id: 'l_d_guide', on: 'chord', q: ['dom'], d: [13, 10, 7, 4], g: 2, r: 'x- -x -x x-', resolves: true },
  ],
  rock: [
    { id: 'siren16', on: 'pent', d: [19, 15, 12, 19, 15, 12, 10, 12], g: 4, r: 'x-xx x-xx x-x-', a: { 0: 'b2', 3: 'b2', 6: 'p', 7: 'v' } },
    { id: 'four_down', on: 'pent', d: [15, 12, 10, 12, 10, 7, 5, 7], g: 4, r: 'xxxx xxxx', a: { 1: 'p', 4: 'p', 7: 'h' } },
    { id: 'reach_hold', on: 'pent', d: [12, 15, 17], g: 4, r: 'x-x- x---', a: { 2: 'b2v' }, w: 1.3 },
    { id: 'reach_let_go', on: 'pent', d: [17, 19, 17, 15, 12], g: 4, r: 'x-x- xxx-', a: { 1: 'b2', 2: 'r', 3: 'p', 4: 'v' }, w: 1.3 },
    { id: 'low_riff', on: 'pent', d: [0, 3, 5, 7, 5, 3, 0], g: 4, r: 'x-xx x-x- x-x-', a: { 1: 'h', 5: 'p', 6: 'v' } },
    { id: 'unison_push', on: 'pent', d: [19, 19, 19], g: 4, r: 'x-x- x---', a: { 0: 'b2', 1: 'b2', 2: 'b2v' }, x: { 0: 0, 1: 0, 2: 0 }, w: 0.7 },
    { id: 'cascade6', on: 'pent', d: [15, 12, 10, 12, 10, 7, 5], g: 6, r: 'xxxxxx x-----', a: { 1: 'p', 4: 'p', 6: 'v' } },
    { id: 'cascade3', on: 'pent', d: [15, 12, 10, 12, 10, 7], g: 3, r: 'xxx xxx', a: { 1: 'p', 4: 'p' } },
    { id: 'climb_slide', on: 'pent', d: [7, 10, 12, 15, 12], g: 4, r: 'x-xx x-x-', a: { 1: 's', 4: 'v' } },
    { id: 'two_strings', on: 'pent', d: [7, 7, 10, 7], g: 2, r: 'xx xx', x: { 0: 5, 1: 5, 2: 5, 3: 5 }, w: 0.5 },
    { id: 'pedal_high', on: 'pent', d: [12, 10, 12, 7, 12, 5, 12, 7], g: 4, r: 'xxxx xxxx', w: 0.7 },
    { id: 'high_reach', on: 'pent', d: [22, 24, 22, 19], g: 4, r: 'x-x- x-x-', a: { 1: 'b2', 2: 'r', 3: 'v' }, w: 1.1 },
    { id: 'slide_in', on: 'pent', d: [5, 7, 10, 12], g: 4, r: 'x-xx x---', a: { 1: 's', 3: 'v' } },
    { id: 'gallop', on: 'pent', d: [0, 0, 0, 3, 0, -2], g: 4, r: 'x-xx x-xx', w: 0.7 },
    { id: 'cry_third', on: 'pent', d: [15, 17, 15, 12, 15], g: 4, r: 'x-x- x-xx', a: { 1: 'b2', 2: 'r', 3: 'p' } },
    { id: 'ballad_third', on: 'chord', q: ['maj', 'dom'], d: [7, 12, 16, 14, 12], g: 4, r: 'x-xx x-x-', a: { 2: 'b2', 3: 'r' }, w: 1.1 },
    { id: 'ballad_minor', on: 'chord', q: ['min'], d: [7, 12, 15, 14, 12], g: 4, r: 'x-xx x-x-', a: { 4: 'v' }, w: 1.1 },
    { id: 'open_fifth', on: 'chord', q: ['maj', 'min', 'pow', 'dom'], d: [0, 7, 12, 14], g: 4, r: 'x-x- x-x-', w: 0.8 },
  ],
  country: [
    { id: 'c_hello', on: 'chord', q: ['maj', 'dom'], d: [3, 4, 7, 9, 7, 4], g: 4, r: 'xxxx x-x-', a: { 1: 'h' }, w: 1.3 },
    { id: 'c_run_up', on: 'chord', q: ['maj', 'dom'], d: [0, 2, 3, 4, 7, 9, 12], g: 4, r: 'xxxx xxx-', a: { 1: 'h', 3: 'h' }, w: 1.2 },
    { id: 'c_run_down', on: 'chord', q: ['maj', 'dom'], d: [12, 9, 7, 4, 3, 2, 0], g: 4, r: 'xxxx xxx-', a: { 2: 'p', 5: 'p' }, w: 1.2 },
    { id: 'c_steel', on: 'chord', q: ['maj', 'dom'], d: [16, 14, 12], g: 4, r: 'x-x- x---', a: { 0: 'b2', 1: 'r' }, x: { 0: 3 }, w: 1.2 },
    { id: 'c_steel_up', on: 'chord', q: ['maj', 'dom'], d: [12, 16, 19], g: 4, r: 'x-x- x---', a: { 1: 'b2', 2: 'v' }, w: 0.9 },
    { id: 'c_sixths', on: 'chord', q: ['maj', 'dom'], d: [16, 14, 12], g: 4, r: 'x-x- x---', x: { 0: -9, 1: -9, 2: -8 }, w: 0.8 },
    { id: 'c_snap', on: 'chord', q: ['maj', 'dom'], d: [7, 7, 9, 7, 4], g: 4, r: 'x.xx x.x-', a: { 0: '.', 3: '.' } },
    { id: 'c_roll', on: 'chord', q: ['maj', 'dom', 'min'], d: [4, 7, 12, 4, 7, 12, 4, 7], g: 4, r: 'xxxx xxxx', w: 0.7 },
    { id: 'c_minor', on: 'chord', q: ['min'], d: [12, 10, 7, 5, 3, 0], g: 4, r: 'xxxx x-x-', a: { 1: 'p', 3: 'p' } },
    { id: 'c_walk_in', on: 'chord', q: ['maj', 'dom'], d: [-5, -3, 0, 2, 4], g: 4, r: 'xxxx x---', a: { 1: 'h', 3: 'h' }, w: 1.1 },
    { id: 'c_chrom_fall', on: 'chord', q: ['maj', 'dom'], d: [7, 6, 5, 4, 0], g: 4, r: 'xxxx x---', a: { 1: 'p' } },
    { id: 'c_trip', on: 'chord', q: ['maj', 'dom'], d: [16, 14, 12, 14, 12, 9], g: 3, r: 'xxx xxx', a: { 1: 'p', 4: 'p' }, w: 0.7 },
    { id: 'c_minor_up', on: 'chord', q: ['min'], d: [0, 3, 5, 7, 10, 12], g: 4, r: 'xxxx x-x-', a: { 1: 'h', 3: 'h' } },
    { id: 'c_thirds', on: 'chord', q: ['dom'], d: [4, 5, 7], g: 4, r: 'x-x- x---', x: { 0: 3, 1: 4, 2: 3 }, w: 0.9 },
    { id: 'c_high_hello', on: 'chord', q: ['maj', 'dom'], d: [15, 16, 12, 9, 7], g: 4, r: 'xxx- x-x-', a: { 1: 'h' } },
    { id: 'c_seven', on: 'chord', q: ['dom'], d: [12, 10, 9, 7, 4], g: 4, r: 'x-xx x-x-', w: 0.9 },
  ],
  funk: [
    { id: 'f_stab', on: 'pent', d: [12, 12, 10, 12], g: 4, r: 'x..x .xx.', a: { 0: '.', 1: '.', 3: '.' } },
    { id: 'f_answer', on: 'pent', d: [15, 12, 10, 12], g: 4, r: 'x.xx .x..', a: { 0: 'c', 1: 'p' } },
    { id: 'f_low', on: 'pent', d: [0, 3, 5, 3, 0], g: 4, r: '.xxx x-x-', a: { 2: 'h', 3: 'p' } },
    { id: 'f_push', on: 'pent', d: [10, 12, 15, 12], g: 4, r: '..xx x.x.', a: { 1: 'h', 2: 'c' } },
    { id: 'f_doubles', on: 'pent', d: [7, 7, 10, 7], g: 4, r: 'x..x .xx.', x: { 0: 5, 1: 5, 2: 5, 3: 5 }, w: 0.8 },
    { id: 'f_octave', on: 'pent', d: [0, 12, 10, 12], g: 4, r: 'x--x .xx.' },
    { id: 'f_climb', on: 'pent', d: [5, 7, 10, 12], g: 4, r: '.xxx x...', a: { 1: 'h', 3: '.' } },
    { id: 'f_chatter', on: 'pent', d: [12, 10, 12, 15, 12], g: 4, r: 'x.xx x.x.', a: { 0: '.', 3: 'c' } },
    { id: 'f_under', on: 'pent', d: [-2, 0, 3, 0], g: 4, r: 'xx.x x...', a: { 1: 'h', 2: 'c' } },
    { id: 'f_six', on: 'pent', d: [9, 10, 12, 10], g: 4, r: 'xx-x .x..', a: { 1: 'h' } },
    { id: 'f_reach', on: 'pent', d: [17, 15, 12, 10], g: 4, r: 'x--x xx..', a: { 0: 'b2', 2: 'p' } },
    { id: 'f_five', on: 'pent', d: [7, 6, 5, 3, 0], g: 4, r: 'xx-x x-x-', a: { 1: 'p', 2: 'p' } },
  ],
}

const FAMILY_LISTS = {
  blues: raw.blues,
  jazz: raw.jazz,
  latin: raw.latin,
  rock: raw.rock,
  country: raw.country,
  funk: raw.funk,
}

const prepare = (f, family) => {
  const { notes, ticks } = readPattern(f.r, f.g)
  return { w: 1, a: {}, x: {}, ...f, family, notes, ticks }
}

/** @type {Record<string, object[]>} */
export const VOCABULARY = Object.fromEntries(
  Object.entries(FAMILY_LISTS).map(([family, list]) => [family, list.map(f => prepare(f, family))]),
)
// Minor blues and blues-rock share the minor-key figures; a rock player borrows from the blues.
VOCABULARY.rock.push(...raw.blues.filter(f => ['curl_home', 'box_fall', 'pull_chain'].includes(f.id))
  .map(f => prepare({ ...f, on: 'pent', w: 0.6 }, 'rock')))
