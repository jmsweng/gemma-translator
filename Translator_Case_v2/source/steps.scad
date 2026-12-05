include <translator_case_v2.scad>
part = "none";
step = 1;
module T() color("SteelBlue") import("tray.stl");
module L() color("Orange") import("lid_inplace.stl");
module C() color("DarkOrange") import("endcap_inplace.stl");
module BTN() { color("Tomato") translate([xi1-0.3, btn_y, btn_z]) rotate([0,90,0]) button_cap(); SW(); }
module SW() translate([xi1+sw_b, btn_y, btn_z]) {
    color("#222") translate([0,-3,-3]) cube([3.5,6,6]);
    color("#555") translate([3.5,0,0]) rotate([0,90,0]) cylinder(d=3.5, h=sw_h-3.5);
    color("Silver") for (y=[-2.25,2.25], z=[-3.25,3.25]) translate([-1.5,y-0.35,z-0.2]) cube([1.5,0.7,0.4]);
    color("Red") translate([-1.5,-2.25,3.25]) cylinder(d=0.8,h=8); color("Black") translate([-1.5,2.25,3.25]) cylinder(d=0.8,h=8);
}
module INS(pts) color("Gold") for (p=pts) translate(p) cylinder(d=4.6, h=1.2);
if (step==1) T();
if (step==2) { T(); dummies_g([1]); }
if (step==3) { T(); dummies_g([1,2]); }
if (step==4) { T(); dummies_g([1,2,3]); }
if (step==5) { T(); dummies_g([1,2,3,6]); BTN(); }
if (step==6) { T(); dummies_g([1,2,3,4,6]); BTN(); }
if (step==7) { T(); dummies_g([1,2,3,4,6]); translate([0,0,45]) { L(); dummies_g([5]); } }
if (step==8) { T(); L(); dummies_g([1,2,3,4,5,6]); }
if (step==9) { T(); L(); dummies_g([1,2,3,4,5,6]); translate([-40,0,0]) { C(); dummies_g([7,9]); } }
if (step==10) { T(); L(); C(); translate([-60,0,0]) dummies_g([8]); color("Black") translate([3.5,2.0,glass]) cube([75.5,51.5,0.15]); }
if (step==11) { color("Orange") import("out/lid.stl"); }   // lid underside for inserts
if (step==12) { translate([0,0,H]) rotate([180,0,0]) { L(); dummies_g([5]); } }
module dummies_g(g) { $dshow = g; dummies(); }
if (step==14) { C(); dummies_g([7,9]); }
if (step==20) { color("SteelBlue") import("tray_cut.stl"); difference(){ BTN(); translate([60,btn_y,0]) cube([100,100,100]); } }   // cut through the button axis
if (step==21) { T(); BTN(); }
if (step==22) { T(); }
// heat-set insert markers (gold, slightly proud of each hole)
module INS_TRAY() color("Gold") {
    for (p=core_holes) translate([p[0],p[1],core_bot-4.4]) cylinder(d=4.6, h=4.4+0.8);
    for (p=lid_posts)  translate([p[0],p[1],split-5.8]) cylinder(d=4.6, h=5.8+0.8);
    for (s=cap_screws) translate([1.5-3.6-0.8, s[0], s[1]]) rotate([0,90,0]) cylinder(d=4.6, h=5.5+0.8);
}
module INS_LID() color("Gold") for (p=strip_holes) translate([p[0],p[1],strip_top-1-0.8]) cylinder(d=4.6, h=3.4+0.8);
if (step==30) { T(); INS_TRAY(); }
if (step==31) { translate([0,0,H]) rotate([180,0,0]) { L(); INS_LID(); } }
module LBL(t, sz=5) color("Red") linear_extrude(0.4) text(t, size=sz, font="Liberation Sans:style=Bold", halign="center", valign="center");
module RING(d=9) color("Red") linear_extrude(0.4) difference() { circle(d=d); circle(d=d-1.4); }
// plan view of the tray from above
if (step==32) { T(); INS_TRAY();
    translate([0,0,60]) {
        for (i=[0:3]) let(p=core_holes[i]) { translate(p) RING(); translate(p+[0,7.5]) LBL(str(i+1)); }
        for (i=[0:1]) let(p=lid_posts[i]) { translate(p) RING(10); translate(p+[-9,0]) LBL(str(i+5)); }
        for (i=[0:1]) let(s=cap_screws[i]) { translate([1, s[0]]) RING(8); translate([-11, s[0]]) LBL(str(i+7)); }
    } }
// end view of the open SD end, looking in (+X)
if (step==33) { T(); INS_TRAY();
    for (i=[0:1]) let(s=cap_screws[i]) translate([-20, s[0], s[1]]) rotate([90,0,-90]) { RING(8); translate([0,8]) LBL(str(i+7)); } }
// lid, underside up (as printed)
if (step==34) { translate([0,0,H]) rotate([180,0,0]) { L(); INS_LID(); }
    translate([0,0,15]) for (i=[0:1]) let(p=strip_holes[i]) { translate([p[0],-p[1]]) RING(); translate([p[0],-p[1]+8]) LBL(str(i+9)); } }
if (step==40) { T(); }
if (step==41) { T(); dummies_g([1,2]); }
if (step==42) { T(); dummies_g([6]); }
