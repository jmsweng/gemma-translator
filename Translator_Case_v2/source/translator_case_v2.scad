// =====================================================================
//  Gemma Translator - compact handheld case  v2
//  Raspberry Pi 5 + 52Pi 3.5" SPI screen + active cooler
//  Geekworm X1200 UPS (2x 18650) under the Pi
//  Seeed reSpeaker Flex XVF3800 Linear (core board under the batteries,
//  4-mic strip under the top edge), two uxcell 40x5 mm speakers (one per end)
//  Soldered power button, LED light pipe, magnetic stylus.
//  Intended material: PA6-GF / PA6-CF (stylus in PETG/PLA).
//
//  Coordinates: X/Y = Raspberry Pi 5 board frame. Origin = Pi board corner
//  at the SD-card end, micro-HDMI side. +X toward the USB/Ethernet end,
//  +Y toward the GPIO edge. Z = 0 is the outside bottom of the case.
//
//  part = "tray" | "lid" | "endcap" | "stylus" | "button" | "assembly" | "dummies"
// =====================================================================

part = "assembly";

/* ----------------- measured / datasheet values ----------------- */
A_bat_to_pi   = 25.1;   // battery bottom -> Pi PCB underside (measured A)
B_bat_to_x12  = 19.0;   // battery bottom -> X1200 PCB underside (measured B)
F_spacer      = 4.4;    // X1200 top -> Pi underside (measured F)
G_pi_to_glass = 24.0;   // Pi PCB underside -> top of screen glass (measured)
holder_w      = 39.7;   // battery holder width (measured E)
x12_t = A_bat_to_pi - B_bat_to_x12 - F_spacer;     // X1200 PCB thickness (1.7)

/* ----------------- general ----------------- */
wall = 2.6; floor_t = 2.4; top_t = 1.4;
r_out = 6;  ch = 0.8;               // corner radius, bed-edge chamfer
fit = 0.25;                         // sliding / mating clearance (PA6)
sl_h = 0.8; sl_d = 1.0;             // shadow line: reveal height x depth
tongue_h = 2.4; tongue_t = 1.2;     // locating tongue inside the lid skirt
$fn = 48;

/* ----------------- stack heights (absolute Z) ----------------- */
core_standoff = 3.0;                 // clears the 2.4 mm through-hole pins under the core board
core_bot = floor_t + core_standoff;  core_top = core_bot + 1.2;
bat_gap  = 7.0;                      // core PCB top -> battery bottom (tallest part under the cells)
bb       = core_top + bat_gap;       // battery bottom
x12_bot  = bb + B_bat_to_x12;  x12_top = x12_bot + x12_t;
pi_bot   = bb + A_bat_to_pi;   pi_top  = pi_bot + 1.6;
glass    = pi_bot + G_pi_to_glass;
H        = glass + 0.1 + top_t;      // overall height
split    = 52.5;                     // tray / lid parting line

/* ----------------- plan layout ----------------- */
xj   = -2.9;               // end-cap joint plane (cap face side of the reveal)
xjb  = xj + sl_h;          // body outer skin starts here
yi0  = -1.8;               // inner wall, HDMI side (X1200 USB-C sticks out 1.5)
yi1  = 68.2;               // inner wall, GPIO side (band for mic strip, FPC, stylus)
strip_len = 110; strip_w = 11;
xs0  = xj + 0.5;           // mic strip start
xi1  = xs0 + strip_len + 0.5;   // inner face of the USB-end wall
xo0  = xj - 8.3;           // outer face of the end cap
xo1  = xi1 + wall;
yo0  = yi0 - wall; yo1 = yi1 + wall;
L = xo1 - xo0; W = yo1 - yo0;
yc = (yo0 + yo1)/2;        // centre line of the end faces

/* ----------------- parts placement ----------------- */
// core board (70.5 x 52.2) mirrored in X: USB-C edge toward HDMI side
core_x0 = 7.5; core_y0 = 8.0; core_L = 70.5; core_W = 52.2;
function core_pt(xl, yl) = [core_x0 + core_L - xl, core_y0 + yl];
core_holes = [core_pt(4,4), core_pt(66.5,4), core_pt(4,48.2), core_pt(66.5,48.2)];
// X1200 / Pi support bosses (3 of the 4 Pi holes; the 4th is over the core board)
pi_dy = -0.5;     // whole X1200/Pi/screen stack shifted toward the HDMI side so the X1200 USB-C sits in the charge port
x12_holes = [for (p=[[3.5,3.5],[3.5,52.5],[61.5,3.5]]) p + [0, pi_dy]];
// mic strip
strip_y0 = 56.9; strip_top = glass + 0.1 - 3.0;     // port face 3 mm below the top plate
mic_x = [for (d=[5.5,38.5,71.5,104.5]) xs0 + d];
mic_y = strip_y0 + 6.18;
strip_holes = [[xs0+23.75, strip_y0+5.5],[xs0+86.25, strip_y0+5.5]];
// speakers (uxcell 40 x 5)
spk_d = 40; spk_t = 5; spk_c = [yc, 30.5];          // [Y, Z] on both end faces
// stylus
sty_af = 5.8;                    // hexagonal stylus, across flats (across corners = sty_af*2/sqrt(3) = 6.7)
sty_flat = sty_af/2;             // stylus lies on a flat: bottom flat is sty_flat below its axis
sty_y = 64.1; sty_z = 24;
ch_hex_af = sty_af + 0.6;        // tray channel: hexagon with 0.3 mm clearance...
ch_peak = ch_hex_af/2 + ch_hex_af/sqrt(3)/2;   // ...and a 45° peak over its top flat (height above the axis)
cap_hole_d = sty_af*2/sqrt(3) + 0.6;          // end cap: plain round hole
notch_d = 10; notch_depth = 3.0; notch_ch = 0.8;   // finger pocket below the stylus end
fl_d = 9.5; fl_t = 2.0;            // stylus flange: diameter, thickness (sits proud of the end-cap face by fl_t)
fl_pin_af = 4.0; fl_pin_l = 1.4;    // hex glue pin on the stylus's back end (flange socket depth = pin + 0.2)
ch_d = 7.0;                      // reference width for the stylus rail (kept so the rail and FPC band don't move)
sty_len = (xi1 - 1.5) - xo0 - 0.5;
mag_d = 4.2; mag_t = 2.2;  sty_mag_x = 6;           // magnet 4x2, 6 mm from the head face
// X1200 parts (from Geekworm DXF)
usbc_x = 51.8; usbc_z = x12_top + 1.6;              // charge port on the HDMI side
led_x = 2.2; led_y = 10.0 + pi_dy; pipe_z = (x12_top + pi_bot)/2;
// lid screws (USB end) and end-cap screws
lid_posts = [[97.5, 2.0], [97.5, 47.0]];
cap_screws = [[11, 8], [63, 8]];                    // [Y, Z] on the cap face, bosses at X = 1
// power button on the USB-end face
btn_y = 3.6; btn_z = 30;
scr_t = 6.0;                     // screen: top of glass to underside of its PCB (measured)
scr_bot = glass - scr_t;         // underside of the screen PCB
scr_tab_x = [12, 36, 60];        // clear of the Pi's USB/Ethernet stack (X 64+)
scr_tab_reach = 2.8;             // how far the tabs reach under the screen PCB edge        // support tabs under the screen's free (HDMI-side) edge
sw_h  = 5.2;                     // switch pocket depth for the switch (body back face to plunger tip). Tested: a
                                 // 6x6x4.3 switch with its legs clicks fine at 5.0 but is a little tight; 5.2 eases it
sw_pk = 6.3;                     // switch pocket width/height for the 6 x 6 mm body (tested: good)
sw_b  = -(0.3 + sw_h + 0.1);     // X of the switch's back face, relative to the inner wall face
cap_h = 2.4;                     // button cap: flange + stem; tip sits 0.5 mm below the end face
cap_back = cap_h + 0.2;          // the cap is lowered this far behind its seat, then pushed forward

echo(str("OUTSIDE  L=", L, "  W=", W, "  H=", H));
echo(str("stylus length = ", sty_len));

// =====================================================================
// helpers
// =====================================================================
module outer_body(x0=xo0, x1=xo1) intersection() {
    hull() {
        for (x=[xo0+r_out, xo1-r_out], y=[yo0+r_out, yo1-r_out]) translate([x,y,0]) {
            cylinder(r1=r_out-ch, r2=r_out, h=ch);
            translate([0,0,ch]) cylinder(r=r_out, h=H-2*ch);
            translate([0,0,H-ch]) cylinder(r1=r_out, r2=r_out-ch, h=ch);
        }
        // SD-end corners: 45° teardrop point toward -X, so the end cap (printed face down) has no
        // flat-starting curve at the bed. Only affects x < xo0 + r_out, i.e. the end cap.
        for (y=[yo0+r_out, yo1-r_out]) translate([xo0+r_out-r_out*sqrt(2), y, ch]) cylinder(r=0.01, h=H-2*ch);
    }
    translate([x0, yo0-1, -1]) cube([x1-x0, W+2, H+2]);
}
// outline inset by d (vertical edges only), z range
module inset_body(d, z0, z1, x0=xo0, x1=xo1) intersection() {
    translate([0,0,z0]) hull() {
        for (x=[xo0+r_out, xo1-r_out], y=[yo0+r_out, yo1-r_out])
            translate([x,y,0]) cylinder(r=max(0.5, r_out-d), h=z1-z0);
        for (y=[yo0+r_out, yo1-r_out]) translate([xo0+r_out-max(0.5, r_out-d)*sqrt(2), y, 0]) cylinder(r=0.01, h=z1-z0);   // matching 45° point
    }
    translate([x0, yo0-1, z0-1]) cube([x1-x0, W+2, z1-z0+2]);
}
module cavity(x0=xj, x1=xi1, z0=floor_t, z1=H-top_t) translate([x0, yi0, z0]) cube([x1-x0, yi1-yi0, z1-z0]);
module rrect(w, h, r) offset(r) offset(-r) square([w,h], center=true);
// horizontal D-shaped channel along X (flat bottom, 45 deg peak on top: prints without support)
module hex2d(af) circle(r=af/sqrt(3), $fn=6);           // flats at top and bottom when used in the YZ plane
module yz_extrude(x0, x1) translate([x0,0,0]) rotate([90,0,90]) linear_extrude(x1-x0) children();
module hex_channel(x0, x1) yz_extrude(x0, x1) hull() { hex2d(ch_hex_af); translate([0, ch_peak]) square(0.01, center=true); }
module d_channel(d, flat, x0, x1) translate([x0,0,0]) rotate([0,90,0]) linear_extrude(x1-x0)
    intersection() {      // 2D x maps to -Z: flat at the bottom, 45-degree peak on top
        hull() { circle(d/2); translate([-d/2*1.4142, 0]) circle(0.01); }
        translate([-2*d, -d]) square([2*d + flat, 2*d]);
    }
module grille(xw, depth) for (i=[-6:6], j=[-6:6]) {
    p = [i*3.0 + (abs(j)%2)*1.5, j*2.6];
    if (norm(p) < 16.5) translate([xw, spk_c[0]+p[0], spk_c[1]+p[1]]) rotate([0,90,0]) cylinder(d=1.8, h=depth, $fn=12);
}

// Counterbore that prints face down without supports ("floating hole" / sacrificial bridge layers).
// Local Z = 0 is the face on the bed; the counterbore goes up 'depth', then two one-layer steps
// (a strip as wide as the hole, then a hole-sized square) so every layer is a straight bridge.
bridge_lh = 0.2;   // set to your slicer's layer height
module cb_hole(d_hole, d_cb, depth, total) {
    translate([0,0,-1]) cylinder(d=d_cb, h=depth+1);
    translate([0,0,depth-0.01]) intersection() { cylinder(d=d_cb, h=bridge_lh+0.01);
        translate([-d_cb, -d_hole/2, 0]) cube([2*d_cb, d_hole, bridge_lh+0.01]); }
    translate([-d_hole/2, -d_hole/2, depth+bridge_lh-0.01]) cube([d_hole, d_hole, bridge_lh+0.01]);
    translate([0,0,depth+2*bridge_lh-0.01]) cylinder(d=d_hole, h=total-depth-2*bridge_lh+0.01);
}

module power_symbol(d=6) {
    difference() { circle(d=d); circle(d=d-1.4); translate([-1.3, 0]) square([2.6, d]); }
    translate([-0.6, -0.2]) square([1.2, d/2 + 0.6]);
}
// screw heads: M3 = ISO 7380 button head (5.7 dia x 1.65), M2.5 = ISO 4762 socket cap (4.5 dia x 2.5)
bh_cb_d = 6.4;  bh_cb_h = 2.0;     // M3 button-head counterbore
sc_cb_d = 5.4;  sc_cb_h = 3.0;     // M2.5 socket-cap counterbore
col_fil_s = 1.5;   // base chamfer on the short core-board standoffs (they're 3 mm tall)
col_fil_t = 3.0;   // base chamfer on the tall X1200 bosses and lid posts
use_inserts = true;   // false: no heat-set inserts; M3 screws cut their own thread in pilot holes
tap_d = 2.6;          // M3 pilot hole for thread-forming into PA6-GF/CF (2.5 if loose, 2.7 if screws bind)
module heatset_m3(depth=5.2) cylinder(d=4.0, h=depth);   // M3 x 4-5 brass insert hole
// M3 screw hole, top of the hole at local z = 'top': insert hole, or a deeper pilot when use_inserts = false
module m3_hole(top, ins_depth, tap_depth) translate([0,0,top - (use_inserts ? ins_depth : tap_depth)])
    cylinder(d = use_inserts ? 4.0 : tap_d, h = (use_inserts ? ins_depth : tap_depth) + 0.6);
// horizontal holes: teardrop with a 45° point, so the roof prints without support.
// Use inside rotate([0,90,0]): local -X becomes world +Z (up).
module teardrop_cyl(d, h) hull() { cylinder(d=d, h=h); translate([-d/2*1.4142, 0, 0]) cylinder(d=0.01, h=h); }
module heatset_m3_h(depth=5.2) teardrop_cyl(4.0, depth);
module m3_hole_h(ins_depth, tap_depth) teardrop_cyl(use_inserts ? 4.0 : tap_d, use_inserts ? ins_depth : tap_depth);

// =====================================================================
// TRAY
// =====================================================================
module tray() {
    difference() {
        union() {
            // shell up to the parting line (open at the end-cap side)
            difference() {
                outer_body(xjb, xo1);
                cavity(xj-1, xi1, floor_t, split+1);
                translate([-100,-100,split]) cube([500, 500, 100]);
            }
            // reveal backing + locating tongue (sits inside the lid skirt)
            intersection() {
                union() {
                    difference() { inset_body(sl_d, split-0.01, split+sl_h, xjb, xo1); translate([xj-1, yi0+fit+tongue_t, 0]) cube([xi1-fit-tongue_t-xj+1, yi1-yi0-2*(fit+tongue_t), 100]); }
                    difference() {
                        translate([xjb, yi0+fit, split+sl_h-0.01]) cube([xi1-fit-xjb, yi1-yi0-2*fit, tongue_h]);
                        translate([xjb-1, yi0+fit+tongue_t, 0]) cube([xi1-fit-tongue_t-xjb+1, yi1-yi0-2*(fit+tongue_t), 100]);
                    }
                }
                translate([xjb,-50,0]) cube([500,500,100]);
            }
            // screen support tabs: rise from the tongue on the HDMI side and reach 1 mm under the
            // screen PCB's free edge (the GPIO header only holds the other side). 60° underside, no support needed.
            for (x=scr_tab_x) intersection() {
              // keep clear of the lid skirt: above the parting line, stay inside the tongue line
              union() { translate([x-10, yi0-5, 0]) cube([20, 20, split]); translate([x-10, yi0+fit, split-0.01]) cube([20, 20, 20]); }
              hull() {
                translate([x-3, yi0-0.5, vent_z + (vent_l)/2/sqrt(2) + 0.2]) cube([6, 0.51, 0.01]);   // on the wall, just above the vents
                translate([x-3, yi0+fit, split+sl_h+0.7]) cube([6, tongue_t, 0.01]);
                translate([x-3, yi0+fit, scr_bot-0.15-0.8]) cube([6, pi_dy+scr_tab_reach-(yi0+fit), 0.8]);
              }
            }
            // ledge under the X1200/Pi stack's 4th corner (Pi hole 61.5, 52.5): a floor pillar there would have to
            // pass through the core board, so this cantilevers in from the stylus rail. 45° underside, prints unsupported.
            ledge_x = 61.5;  ledge_tip = 52.5 + pi_dy;   // reaches ~3 mm under the X1200 edge
            hull() {
                translate([ledge_x-3, sty_y-ch_d/2-1.2-0.01, x12_bot-10.4]) cube([6, 0.1, 10.4]);
                translate([ledge_x-3, ledge_tip, x12_bot-2.4]) cube([6, 0.1, 2.4]);
            }
            // core board standoffs
            for (p=core_holes) translate([p[0],p[1],0]) cylinder(d=6.5, h=core_bot);
            // X1200 / Pi bosses
            for (p=x12_holes) translate([p[0],p[1],0]) cylinder(d=6.5, h=x12_bot);
            // lid screw posts + stiffening rib
            for (p=lid_posts) translate([p[0],p[1],0]) cylinder(d=7, h=split);
            // 45° fillet-chamfers where the support columns meet the floor, so they're less likely to snap off
            // (clipped to the tray's inside so they never reach into the end cap or the walls' outer faces)
            intersection() {
                union() {
                    for (p=core_holes) translate([p[0],p[1],floor_t-0.01]) cylinder(d1=6.5+2*col_fil_s, d2=6.5, h=col_fil_s+0.01);
                    for (p=x12_holes)  translate([p[0],p[1],floor_t-0.01]) cylinder(d1=6.5+2*col_fil_t, d2=6.5, h=col_fil_t+0.01);
                    for (p=lid_posts)  translate([p[0],p[1],floor_t-0.01]) cylinder(d1=7+2*col_fil_t, d2=7, h=col_fil_t+0.01);
                }
                translate([xjb, yi0-0.5, 0]) cube([xi1-xjb+0.5, yi1-yi0+1, 20]);
            }
            translate([lid_posts[1][0], lid_posts[1][1]-0.8, 0]) cube([xi1-spk_t-0.2-1.2+0.5 - lid_posts[1][0], 1.6, split-0.5]);
            // end-cap screw bosses (horizontal inserts)
            for (s=cap_screws) translate([1.5, s[0], floor_t-0.01]) cylinder(d=7, h=s[1]+4-floor_t);
            // stylus channel bar along the GPIO-side wall
            translate([xjb, sty_y - ch_d/2 - 1.2, sty_z - ch_d/2 - 1.2]) cube([xi1 - xjb, yi1 - (sty_y - ch_d/2 - 1.2) + 0.1, ch_d/2 + 1.2 + ch_peak + 1.2]);  // covers the channel's 45° peak
            // ...with a 45° chamfer under it so it prints without support
            translate([xjb, 0, 0]) rotate([90,0,90]) linear_extrude(xi1 - xjb) polygon([
                [sty_y - ch_d/2 - 1.2, sty_z - ch_d/2 - 1.2 + 0.01],
                [yi1 + 0.1,            sty_z - ch_d/2 - 1.2 + 0.01],
                [yi1 + 0.1,            sty_z - ch_d/2 - 1.2 - (yi1 + 0.1 - (sty_y - ch_d/2 - 1.2))]]);
            // USB-end speaker cradle: U-channel with a back lip, open at the top (speaker slides down)
            // Above the speaker's centre the slot is straight-sided, so the speaker drops straight in (hot-glue it).
            difference() {
                intersection() {
                    translate([xi1-spk_t-0.2-1.2, spk_c[0], spk_c[1]]) rotate([0,90,0]) difference() {
                        cylinder(d=spk_d+0.4+3.2, h=spk_t+0.2+1.2);
                        translate([0,0,1.2]) cylinder(d=spk_d+0.4, h=spk_t+3);
                        translate([0,0,-1]) cylinder(d=spk_d-6, h=5);
                    }
                    translate([xi1-10, yi0, floor_t]) cube([12, yi1-yi0, spk_c[1]+8-floor_t]);
                }
                translate([xi1-spk_t-0.2, spk_c[0]-(spk_d+0.4)/2, spk_c[1]]) cube([spk_t+1, spk_d+0.4, 20]);
            }
            for (sd=[-1,1]) translate([xi1-spk_t-0.2-1.2, spk_c[0] + (sd<0 ? -(spk_d+0.4)/2-1.6 : (spk_d+0.4)/2), spk_c[1]-0.01])
                cube([spk_t+0.2+1.2+0.01, 1.6, 8.01]);
            // fill under the speaker cradle down to the floor, so its curved underside isn't an overhang
            difference() {
                translate([xi1-spk_t-0.2-1.2, spk_c[0]-(spk_d+3.6)/2, floor_t-0.01]) cube([spk_t+1.4+0.1, spk_d+3.6, spk_c[1]-floor_t]);
                translate([xi1-spk_t-0.2, spk_c[0], spk_c[1]]) rotate([0,90,0]) cylinder(d=spk_d+0.4, h=spk_t+3);
                translate([xi1-spk_t-0.2-1.3, spk_c[0], spk_c[1]]) rotate([0,90,0]) cylinder(d=spk_d-6, h=2);
            }
            // power-switch cradle (6x6 tactile switch), open on top. Assembly (checked as swept paths):
            //  1. lower the button cap, stem toward the wall, into the wide slot just behind the wall,
            //     then push it forward: stem into the hole, flange into its seat;
            //  2. lower the switch into its pocket behind it, plunger toward the cap. Its leg stubs
            //     slide down the two channels in the back wall.
            translate([xi1, btn_y, btn_z]) difference() {
                translate([sw_b-1.6, -6, -6.5]) cube([-(sw_b-1.6)+0.1, 12, 10.8]);
                translate([sw_b, -sw_pk/2, -sw_pk/2]) cube([-sw_b+0.1, sw_pk, 20]);    // switch body, open top
                for (sy=[-1,1]) translate([sw_b-2, sy > 0 ? 1.55 : -2.95, -20])         // leg-stub channels, full height
                    cube([2.01, 1.4, 40]);
                translate([-(0.3+cap_back+0.2), -4.6, -4.3]) cube([0.3+cap_back+0.2+0.7, 9.2, 20]);   // cap slot, open top
            }
        // 45° wedge under the switch cradle, so its flat underside isn't an overhang
        translate([xi1, btn_y, btn_z]) hull() {
            translate([sw_b-1.6, -6, -6.5]) cube([-(sw_b-1.6)+0.1, 12, 0.01]);
            translate([-0.01, -6, -6.5 + (sw_b-1.6)]) cube([0.11, 12, 0.01]);
        }
        // 45° chamfer under the inward step of the reveal/tongue ring at the parting line
        difference() {
            translate([xjb, yi0-0.5, split-tongue_t-fit-0.05]) cube([xi1-xjb+0.5, yi1-yi0+1, tongue_t+fit+0.05]);
            hull() {
                translate([xjb-1, yi0-0.05, split-tongue_t-fit-0.1]) cube([xi1-xjb+1+0.05, yi1-yi0+0.1, 0.01]);
                translate([xjb-1, yi0+fit+tongue_t, split+0.01]) cube([xi1-fit-tongue_t-xjb+1, yi1-yi0-2*(fit+tongue_t), 0.01]);
            }
        }
        }
        // ---- cut-outs ----
        // core standoff inserts
        for (p=core_holes) translate([p[0],p[1],0]) m3_hole(core_bot, 4.4, 5.0);   // no-insert: pilot deep enough for M3 x 6 (0.4 mm floor skin left)
        // X1200 boss: M2.5 clearance + counterbore from below (use M2.5 x 30)
        for (p=x12_holes) translate([p[0],p[1],0]) cb_hole(2.8, sc_cb_d, sc_cb_h, x12_bot+1);
        // lid post inserts
        for (p=lid_posts) translate([p[0],p[1],0]) m3_hole(split, 5.8, 11);
        // end-cap screw inserts (horizontal, from the cap side)
        for (s=cap_screws) translate([1.5-3.6, s[0], s[1]]) rotate([0,90,0]) m3_hole_h(5.5, 6.5);
        // stylus channel
        translate([0, sty_y, sty_z]) hex_channel(xjb-1, xi1-1.5);
        // USB-end speaker grille
        grille(xi1-1, wall+2);
        // power button: recessed counterbore + hole, embossed symbol
        translate([xo1-1.0, btn_y, btn_z]) rotate([0,90,0]) cylinder(d=9.2, h=2);
        translate([xi1-1, btn_y, btn_z]) rotate([0,90,0]) teardrop_cyl(6.4, wall-0.6);       // stops 0.6 mm short of the outer recess
        translate([xo1-1.7, btn_y, btn_z]) rotate([0,90,0]) cylinder(d=6.4, h=2.2);   // round where it shows
        translate([xi1-1.3, btn_y, btn_z]) rotate([0,90,0]) teardrop_cyl(8.8, 2.0);   // cap flange seat, 0.7 into the wall
        translate([xo1-0.5, btn_y, btn_z+9]) rotate([90,0,90]) linear_extrude(1) power_symbol(6);
        // charge port (X1200 USB-C) + plug recess
        translate([usbc_x, yo0-1, usbc_z]) rotate([-90,0,0]) linear_extrude(wall+2) rrect(9.8, 4.2, 1.6);
        translate([usbc_x, yo0-1, usbc_z]) rotate([-90,0,0]) linear_extrude(1+1.0) rrect(12.6, 7.2, 2.6);
        // cooler vents on both long sides: 45° slots like the original Pi case (1 x 12 mm, 5 mm pitch).
        // Mirrored per side so both lean '/' seen from outside. The 45° roof prints without support.
        for (i=[0:vent_n-1]) let(x = vent_x0 + i*vent_pitch) {
            translate([x, yo0-1, vent_z]) vent_slot(+1);
            translate([x, yi1-1, vent_z]) vent_slot(-1);
        }
        // rim relief above the power-switch cradle, so the cap and switch can be lowered in
        translate([xi1-fit-tongue_t-0.3, btn_y-6, btn_z]) cube([fit+tongue_t+0.3+0.01, 12, 40]);
        translate([xi1-6, yi0-0.01, btn_z]) cube([6.01, fit+tongue_t+0.3, 40]);   // and on the side wall at that corner
        // rim relief above the USB-end speaker, so the speaker drops straight into its slot
        translate([xi1-fit-tongue_t-0.3, spk_c[0]-(spk_d+0.4)/2, spk_c[1]+spk_d/2-0.5]) cube([fit+tongue_t+0.3+0.01, spk_d+0.4, 10]);
        // shallow relief in the HDMI-side wall for the Pi's USB-C / micro-HDMI ports (stack shifted by pi_dy)
        translate([4, yi0-0.6, pi_top-0.5]) cube([44, 0.61, 4.5]);
        // rubber-foot recesses
        for (x=[16, xi1-14], y=[1.5, 64]) translate([x, y, -1]) cylinder(d=10.4, h=2);
    }
}

vent_w = 1.0;  vent_l = 12;  vent_pitch = 5;  vent_n = 13;  vent_z = 47;
vent_x0 = 43 - (vent_n-1)*vent_pitch/2;
module vent_slot(dir) hull() for (t=[-1,1])
    translate([dir*t*(vent_l-vent_w)/2/sqrt(2), 0, t*(vent_l-vent_w)/2/sqrt(2)]) rotate([-90,0,0]) cylinder(d=vent_w, h=wall+2, $fn=16);

// =====================================================================
// LID  (printed top face down)
// =====================================================================
module lid() {
    difference() {
        union() {
            difference() {
                outer_body(xjb, xo1);
                translate([-100,-100,-1]) cube([500,500,split+sl_h+1]);          // reveal below the skirt
                cavity(xj-1, xi1, 0, H-top_t);
            }
            // tab that slides into the end cap (cap holds the lid down at this end)
            translate([xj-3.0, 6, H-top_t-1.6]) cube([3.0 + (xjb-xj) + 1, 50, 1.6]);
            translate([xjb, 6, H-top_t-1.6]) cube([1, 50, 1.6+top_t-0.4]);
            // lid screw bosses (rest on the tray posts)
            for (p=lid_posts) translate([p[0],p[1],split+0.1]) { cylinder(d=7, h=H-split-0.2); translate([0,0,split+sl_h+tongue_h+1-split-0.1]) cylinder(d1=7, d2=9, h=1); translate([0,0,split+sl_h+tongue_h+2-split-0.1]) cylinder(d=9, h=H-(split+sl_h+tongue_h+2)-0.1); }   // wider near the top for the button-head counterbore
            // mic-strip bosses (M3 x 3 inserts) and acoustic port tubes
            for (p=strip_holes) translate([p[0],p[1],strip_top]) cylinder(d=6.5, h=H-strip_top-0.3);
            for (x=mic_x) translate([x, mic_y, strip_top+0.7]) cylinder(d=6.4, h=H-strip_top-1.0);
        }
        // the tongue of the tray slides in here
        difference() {
            cavity(xjb-1, xi1+0.01, split, split+sl_h+tongue_h+0.3);
            translate([xjb-2, yi0+tongue_t+2*fit, 0]) cube([xi1-xjb-tongue_t-2*fit+2, yi1-yi0-2*(tongue_t+2*fit), 100]);
        }
        // screen window, chamfered outward
        // straight opening, run up past where the chamfer starts so the two cuts cross cleanly
        // (coincident faces here made slivers at two corners that slicers bridged as an overhang wall)
        translate([3.5, 2.0, glass-1]) cube([75.5, 51.5, H-glass+1-0.3]);
        // 45° chamfer, 1.0 deep at the top face; the frustum is extended below so it never shares a face with the box
        win_ch = 1.0;
        translate([3.5+75.5/2, 2.0+51.5/2, 0]) hull() {
            translate([0,0,H-win_ch-1.0]) linear_extrude(0.01) square([75.5-2, 51.5-2], center=true);
            translate([0,0,H+0.01]) linear_extrude(0.01) square([75.5+2*win_ch+0.02, 51.5+2*win_ch+0.02], center=true);
        }
        // mic ports
        for (x=mic_x) translate([x, mic_y, strip_top]) cylinder(d=1.4, h=H, $fn=16);
        for (x=mic_x) translate([x, mic_y, strip_top-1]) cylinder(d=2.0, h=H-strip_top-top_t+1, $fn=16);
        // strip inserts (M3 x 3)
        for (p=strip_holes) translate([p[0],p[1],strip_top-1]) cylinder(d=use_inserts ? 4.0 : tap_d, h=1+(use_inserts ? 3.4 : 3.6));
        // M3 button-head lid screws: counterbore from the top face (bed side when printed, so bridged)
        for (p=lid_posts) translate([p[0],p[1],H]) mirror([0,0,1]) cb_hole(3.4, bh_cb_d, bh_cb_h, H-split+1);
    }
}

// =====================================================================
// END CAP  (printed outer face down)
// =====================================================================
cap_in = xj;                // inner face of the cap
module endcap() {
    difference() {
        union() {
            difference() {
                outer_body(xo0, cap_in);
                inset_body(2.0, 2.0, H-2.0, xo0+2.0, cap_in+1);                       // hollow, 2 mm walls
            }
            // reveal backing ring between cap and body
            difference() { inset_body(sl_d, sl_d, H-sl_d, cap_in-0.01, xjb); cavity(cap_in-1, xjb+1, floor_t, H-top_t); }
            // speaker cradle (speaker drops in from the inside)
            translate([xo0+2.0, spk_c[0], spk_c[1]]) rotate([0,90,0]) difference() {
                cylinder(d=spk_d+0.4+3.2, h=spk_t+0.2);
                translate([0,0,-1]) cylinder(d=spk_d+0.4, h=spk_t+3);
            }
            // screw bosses
            for (s=cap_screws) translate([xo0, s[0], s[1]]) rotate([0,90,0]) cylinder(d=9, h=cap_in-xo0);
            // stylus sleeve + magnet block
            translate([xo0, sty_y-notch_d/2-1.2, sty_z-notch_d/2-4-1.5]) cube([cap_in-xo0, notch_d+2.4, notch_d/2+4+1.5 + cap_hole_d/2 + 1.6]);  // holds the stylus hole, finger pocket and magnet
            // light-pipe tube reaching into the gap between the X1200 and the Pi
            translate([xo0, led_y, pipe_z]) rotate([0,90,0]) cylinder(d=3.4, h=(led_x-1.2)-xo0);
        }
        // speaker grille + wire hole
        grille(xo0-1, 2.0+2);
        translate([xo0+2.0+spk_t-1, spk_c[0]+spk_d/2-3, spk_c[1]-1.5]) cube([4, 6, 3]);
        // screws: counterbored M3 x 10
        for (s=cap_screws) translate([xo0, s[0], s[1]]) rotate([0,90,0]) cb_hole(3.4, bh_cb_d, bh_cb_h, 19);
        // stylus: channel, head recess, finger notch, magnet pocket (open toward the inside)
        translate([xo0-1, sty_y, sty_z]) rotate([0,90,0]) cylinder(d=cap_hole_d, h=cap_in-xo0+2);       // round stylus hole
        // finger pocket: flat-bottomed counterbore below the stylus end, chamfered at the face
        translate([xo0-1, sty_y, sty_z-4]) rotate([0,90,0]) cylinder(d=notch_d, h=notch_depth+1);
        translate([xo0-0.01, sty_y, sty_z-4]) rotate([0,90,0]) cylinder(d1=notch_d+2*notch_ch, d2=notch_d, h=notch_ch);
        translate([xo0-1, sty_y, sty_z-4]) rotate([0,90,0]) cylinder(d=notch_d+2*notch_ch, h=1.01);
        // magnet pocket under the hole (open toward the inside)
        translate([xo0+sty_mag_x-mag_d/2, sty_y-mag_d/2, sty_z-cap_hole_d/2-0.6-mag_t]) cube([cap_in-xo0, mag_d, mag_t]);
        // light pipe (1.75 mm clear PETG filament)
        translate([xo0-1, led_y, pipe_z]) rotate([0,90,0]) cylinder(d=1.9, h=20, $fn=16);
        // slot for the lid tab
        translate([xj-3.0-fit, 6-fit, H-top_t-1.6-fit]) cube([3.0+fit+1, 50+2*fit, 1.6+2*fit]);
    }
}

// =====================================================================
// STYLUS (PETG/PLA, printed on its flat) and BUTTON CAP
// =====================================================================
module stylus() {
    // hexagonal rod lying on a flat; its back end is flush with the end-cap face, with a short hex pin
    // that the separately printed flange (stylus_flange) is glued onto. The tip tapers down to a
    // 0.9 mm ball sitting on the bottom-flat plane, so the rod prints flat on the bed.
    difference() {
        union() {
            yz_extrude(-fl_pin_l, 0.01) translate([0, -(sty_af-fl_pin_af)/2]) hex2d(fl_pin_af);   // glue pin, bottom flush with the rod's bottom flat
            yz_extrude(0, sty_len-14) hex2d(sty_af);
            hull() {
                yz_extrude(sty_len-14, sty_len-13.99) hex2d(sty_af);
                translate([sty_len-0.9, 0, -sty_flat+0.9]) sphere(r=0.9, $fn=24);
            }
        }
        translate([sty_mag_x, 0, -sty_flat-0.01]) cylinder(d=mag_d, h=mag_t);                  // magnet pocket on the bottom flat
        translate([3.6, -0.4, sty_flat-0.4]) cube([6, 0.8, 1]);                               // groove on the top flat: 'groove up'
    }
}
// Flange glued onto the stylus's back end: sits against the end-cap face (it's also the stop), and a
// fingernail in the finger pocket below catches its lower edge. Modelled with its inner face at z = 0
// and the outer face at z = -fl_t; printed outer face down.
module stylus_flange() difference() {
    union() {
        translate([0,0,-fl_t]) cylinder(d1=fl_d-2*0.6, d2=fl_d, h=0.6, $fn=64);              // chamfered outer edge
        translate([0,0,-fl_t+0.6]) cylinder(d=fl_d, h=fl_t-0.6-0.3, $fn=64);
        translate([0,0,-0.3]) cylinder(d1=fl_d, d2=fl_d-0.6, h=0.3, $fn=64);                  // small chamfer on the gripped edge
    }
    // hex socket for the pin, offset like the pin so the flange is centred on the rod.
    // Flange local x/y are the stylus's Y/Z (see flange_on_stylus), so the 2D hex matches hex2d's orientation.
    translate([0, 0, -fl_pin_l-0.2]) linear_extrude(fl_pin_l+0.21)
        translate([0, -(sty_af-fl_pin_af)/2]) circle(r=(fl_pin_af+0.25)/sqrt(3), $fn=6);
}
// places the flange in stylus coordinates: flange (x, y, z) -> stylus (X=z, Y=x, Z=y)
module flange_on_stylus() multmatrix([[0,0,1,0],[1,0,0,0],[0,1,0,0],[0,0,0,1]]) children();
module button_cap() {   // printed; stem through the wall, flange behind it
    cylinder(d=6.0, h=cap_h);
    cylinder(d=8.4, h=1.0);
}

// =====================================================================
// DUMMY PARTS (for checking only)
// =====================================================================
$dshow=[1,2,3,4,5,6,7,8,9];
function sh(n) = len(search(n, $dshow)) > 0;
module dummies() {
    if (sh(1)) color("MediumPurple") translate([core_x0, core_y0, core_bot]) cube([core_L, core_W, 1.2]);
    // core board parts (mirrored): terminal, speaker JST, FPC (GPIO edge); USB-C, PH, jack (HDMI edge)
    if (sh(1)) color("DarkSlateGray") {
        translate([core_pt(57,0)[0], core_y0+core_W-6, core_top]) cube([8, 6, 8.6]);
        translate([core_pt(18.5,0)[0], core_y0+core_W-6, core_top]) cube([8.5, 6, 6.4]);
        translate([core_pt(43,0)[0], core_y0+core_W-4, core_top]) cube([16, 4, 2]);
        translate([core_pt(38,0)[0], core_y0-2, core_top]) cube([9, 7.5, 3.2]);
        translate([core_pt(19,0)[0], core_y0, core_top]) cube([11, 6, 6.7]);
        translate([core_pt(62,0)[0], core_y0-2, core_top]) cube([9, 14, 5.5]);
    }
    if (sh(2)) translate([0, pi_dy, 0]) color("Green") translate([5, 28-holder_w/2, bb]) cube([80, holder_w, x12_bot-bb]);
    if (sh(2)) translate([0, pi_dy, 0]) color("DarkGreen") translate([0,0,x12_bot]) cube([85, 56, x12_t]);
    if (sh(2)) translate([0, pi_dy, 0]) color("DarkGreen") translate([usbc_x-4.5, -1.5, x12_top]) cube([9, 7, 3.2]);          // X1200 USB-C
    if (sh(2)) translate([0, pi_dy, 0]) color("DarkGreen") translate([-2.6, 39.5, x12_bot-3.5]) cube([8, 7, 3.5]);             // X1200 button
    if (sh(3)) translate([0, pi_dy, 0]) color("ForestGreen") translate([0,0,pi_bot]) cube([85, 56, 1.6]);
    if (sh(3)) translate([0, pi_dy, 0]) color("Silver") translate([64, 2, pi_top]) cube([23.2, 53, 16]);                        // USB/Ethernet
    if (sh(3)) translate([0, pi_dy, 0]) color("Silver") translate([6, -1.4, pi_top]) cube([40, 7, 3.5]);                         // USB-C/HDMI
    if (sh(3)) translate([0, pi_dy, 0]) color("Silver") translate([-2.5, 21, pi_bot-1.6]) cube([15, 12, 1.6]);                   // SD card
    if (sh(3)) translate([0, pi_dy, 0]) color("DimGray") translate([20, 8, pi_top]) cube([42, 40, 8]);                            // cooler
    if (sh(4)) translate([0, pi_dy, 0]) color("Black") translate([0, 0, scr_bot]) cube([85, 56, scr_t]);                              // screen
    if (sh(5)) color("RoyalBlue") translate([xs0, strip_y0, strip_top-1.2]) cube([strip_len, strip_w, 1.2]);
    if (sh(5)) color("RoyalBlue") translate([xs0+48, strip_y0+2, strip_top-3.2]) cube([14, 7, 2]);       // strip FPC conn.
    if (sh(6)) color("Gold") translate([xi1-spk_t, spk_c[0], spk_c[1]]) rotate([0,90,0]) cylinder(d=spk_d, h=spk_t);
    if (sh(7)) color("Gold") translate([xo0+2.0, spk_c[0], spk_c[1]]) rotate([0,90,0]) cylinder(d=spk_d, h=spk_t);
    if (sh(3)) translate([0, pi_dy, 0]) color("Orange") translate([87.2, 23, pi_top+0.5]) cube([8, 12, 10]);                       // angled USB-A plug
    if (sh(2)) translate([0, pi_dy, 0]) color("Gray") for (p=[[3.5,3.5],[3.5,52.5],[61.5,3.5],[61.5,52.5]]) translate([p[0],p[1],x12_top]) cylinder(d=5, h=F_spacer);
    if (sh(8)) color("White") translate([xo0, sty_y, sty_z]) { stylus(); flange_on_stylus() stylus_flange(); }
    if (sh(9)) color("LightCyan") translate([xo0, led_y, pipe_z]) rotate([0,90,0]) cylinder(d=1.75, h=led_x+0.8-xo0);
}

module assembly() {
    color("SteelBlue") tray();
    color("Orange", 0.5) lid();
    color("DarkOrange") endcap();
    dummies();
}

if (part=="tray")     tray();
if (part=="lid")      translate([0,0,H]) rotate([180,0,0]) lid();
if (part=="lid_inplace") lid();
if (part=="endcap")   rotate([0,-90,0]) translate([-xo0,0,0]) endcap();
if (part=="endcap_inplace") endcap();
if (part=="stylus")   translate([0,0,sty_flat]) stylus();
if (part=="stylus_flange") translate([0,0,fl_t]) stylus_flange();
if (part=="button")   button_cap();
if (part=="dummies")  dummies();
if (part=="assembly") assembly();

// preview helpers
explode = 0;
if (part=="exploded") {
    color("SteelBlue") tray();
    color("Orange") translate([0,0,explode]) lid();
    color("DarkOrange") translate([-explode,0,0]) endcap();
    translate([0,0,explode*0.45]) dummies();
}
if (part=="closed") { color("SteelBlue") tray(); color("Orange") lid(); color("DarkOrange") endcap();
    color("Black") translate([3.5,2.0,glass]) cube([75.5,51.5,0.15]); }
if (part=="section") difference() { union() { color("SteelBlue") tray(); color("Orange") lid(); color("DarkOrange") endcap(); dummies(); }
    translate([-50, -50, -10]) cube([300, 50+sec_y, 100]); }
sec_y = 34;
